// Comprovantes de pagamento (imagem ou PDF): arquivo no aparelho e, com a conta da família, no bucket privado do servidor.
import * as db from './db.js';
import { esc, uuid } from './util.js';
import { receiptFile } from './sync.js';
import { openSheet, toast, buzz } from './ui.js';

export const MAX_PER_BILL = 5;
const MAX_PDF = 5 * 1024 * 1024, MAX_IMG = 25 * 1024 * 1024, SIDE = 1800;
export const ACCEPT = 'image/*,application/pdf,.pdf';
export const sizeText = n => n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1).replace('.', ',')} MB`;

export const receiptsOf = async id => (await db.list('bill_receipts')).filter(r => r.bill_id === id).sort((a, b) => a.created_at.localeCompare(b.created_at));
export const billsWithReceipt = async () => new Set((await db.list('bill_receipts')).map(r => r.bill_id));

/** Valida pelo CONTEÚDO (não pela extensão). Foto é reduzida e regravada em JPEG, o que também remove a localização (GPS) do arquivo. */
export async function prepare(file) {
  const head = new TextDecoder('latin1').decode(await file.slice(0, 1024).arrayBuffer()), base = (file.name || 'comprovante').replace(/\.[^.]*$/, '').slice(0, 80) || 'comprovante';
  if (head.includes('%PDF-')) {
    if (file.size > MAX_PDF) throw new Error('PDF grande demais (máximo 5 MB).');
    return { name: `${base}.pdf`, mime: 'application/pdf', blob: new Blob([file], { type: 'application/pdf' }) };
  }
  if (file.size > MAX_IMG) throw new Error('Imagem grande demais (máximo 25 MB).');
  let bmp; try { bmp = await createImageBitmap(file); } catch { throw new Error('Formato não aceito. Use foto, print (JPG, PNG) ou PDF.'); }
  const k = Math.min(1, SIDE / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height); bmp.close?.();
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.82));
  if (!blob) throw new Error('Não foi possível ler a imagem.');
  return { name: `${base}.jpg`, mime: 'image/jpeg', blob };
}
/** Anexa os arquivos à conta. Um arquivo inválido não impede os outros. Retorna quantos entraram. */
export async function attach(billId, files) {
  let room = MAX_PER_BILL - (await receiptsOf(billId)).length, n = 0, err = '';
  for (const f of files) {
    if (room <= 0) { err = `Máximo de ${MAX_PER_BILL} comprovantes por conta.`; break; }
    try { const p = await prepare(f); const id = uuid(); await db.fileSet(id, p.blob); await db.put('bill_receipts', { id, bill_id: billId, name: p.name, mime: p.mime, size_bytes: p.blob.size }); n++; room--; }
    catch (e) { err = e?.name === 'QuotaExceededError' ? 'Sem espaço no aparelho para guardar o comprovante.' : e.message || 'Não foi possível anexar.'; }
  }
  if (n) buzz(20);
  if (err) toast(err); else if (n) toast(n === 1 ? 'Comprovante anexado' : `${n} comprovantes anexados`);
  return n;
}

const toFile = r => new File([r.blob], r.name, { type: r.mime });
function save(r) { const u = URL.createObjectURL(r.blob), a = Object.assign(document.createElement('a'), { href: u, download: r.name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60_000); }
export async function viewReceipt(id, back) {
  const row = await db.get('bill_receipts', id); if (!row || row.deleted_at) return;
  const blob = await receiptFile(row); if (!blob) return toast('Este comprovante está no servidor. Conecte-se à internet para abrir.');
  const r = { ...row, blob };
  const img = r.mime.startsWith('image/'), url = img ? URL.createObjectURL(r.blob) : null;
  let can = false; try { can = !!navigator.canShare?.({ files: [toFile(r)] }); } catch { /* sem suporte */ }
  const s = openSheet(`<h2>Comprovante</h2>${img ? `<img class="rc-img" src="${url}" alt="Comprovante">` : `<p><b>${esc(r.name)}</b></p><p class="muted">PDF, ${sizeText(r.size_bytes)}</p>`}
    <div class="actions"><button class="btn" id="v-save" type="button">${img ? 'Baixar' : 'Abrir PDF'}</button>${can ? '<button class="btn ghost" id="v-share" type="button">Compartilhar</button>' : ''}</div>
    <div class="actions"><button class="btn ghost" id="v-back" type="button">Voltar</button><button class="btn danger" id="v-del" type="button">Excluir</button></div>`, { onClose: () => { if (url) URL.revokeObjectURL(url); } });
  const $ = q => s.el.querySelector(q);
  $('#v-save').addEventListener('click', () => save(r));
  $('#v-share')?.addEventListener('click', () => navigator.share({ files: [toFile(r)], title: 'Comprovante' }).catch(() => {}));
  $('#v-back').addEventListener('click', () => back?.());
  $('#v-del').addEventListener('click', async () => { await db.remove('bill_receipts', id); s.close(); toast('Comprovante excluído', { label: 'Desfazer', run: () => db.put('bill_receipts', { id, deleted_at: null }) }); });
}

// ───── backup ─────
const toData = b => new Promise((ok, no) => { const f = new FileReader(); f.onload = () => ok(f.result); f.onerror = () => no(f.error); f.readAsDataURL(b); });
/** Comprovantes para o backup. Os que só estão no servidor são baixados; `missing` conta os que não deu para incluir. */
export async function exportAll() {
  const out = []; let missing = 0;
  for (const r of await db.list('bill_receipts')) { const b = await receiptFile(r); if (b) out.push({ id: r.id, bill_id: r.bill_id, name: r.name, data: await toData(b) }); else missing++; }
  return { list: out, missing };
}
export async function importAll(list, billIds) {
  const rows = [];
  for (const r of list) {
    const m = /^data:(image\/jpeg|application\/pdf);base64,([A-Za-z0-9+/=]+)$/.exec(r?.data || '');
    if (!m || !billIds.has(r.bill_id) || !/^[0-9a-f-]{36}$/i.test(r.id)) continue;
    const blob = new Blob([Uint8Array.from(atob(m[2]), c => c.charCodeAt(0))], { type: m[1] });
    await db.fileSet(r.id, blob); rows.push({ id: r.id, bill_id: r.bill_id, name: String(r.name || 'comprovante').slice(0, 90), mime: m[1], size_bytes: blob.size, deleted_at: null });
  }
  await db.putMany('bill_receipts', rows);
  return rows.length;
}
