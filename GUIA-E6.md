# Prosperity — Etapa 6 (Saúde financeira) — modo local

Inclui tudo de E0–E5. Continua 100% local; pesos e metas da nota ficam só neste aparelho (kv local) até a etapa de nuvem, quando migram para `family_settings` (editáveis só pelo admin).

## Publicar
Suba TODOS os arquivos do zip (sem pastas) para a raiz do repositório. Novos: `health.js`, `confetti.js`. Toque em "Atualizar" no app (service worker `prosperity-e6-1`). Teste antes com `Prosperity-teste.html`.

## Metodologia (determinística)
**Base de cálculo**: média dos até 3 meses FECHADOS anteriores, contando só meses a partir do primeiro lançamento (mês sem lançamento depois do primeiro conta como zero). Sem mês fechado com dados: usa o mês corrente parcial e sinaliza "base provisória".

| Indicador | Fórmula | Pontuação (0–1) | Padrão |
|---|---|---|---|
| Poupança | (receita − despesa) ÷ receita, médias da base | taxa ÷ meta, limitado a 0–1 (negativa = 0) | meta 20% · peso 30 |
| Reserva | saldo das contas marcadas "reserva" ÷ despesa mensal média | meses ÷ meta, 0–1 | meta 6 meses · peso 30 |
| Dívidas | soma das parcelas mensais das dívidas ativas ÷ receita média | ≤ saudável = 1; ≥ crítico = 0; linear entre | 20% / 50% · peso 25 |
| Limites | no mês corrente: dentro = 1, aviso = 0,5, estourado = 0, média | média | peso 15 |

**Nota** = Σ(peso × pontuação) ÷ Σ(pesos dos componentes com dados) × 100, arredondada. Componente sem dados (ex.: sem limite definido, sem conta de reserva, sem receita) sai do cálculo e os pesos são renormalizados; a tela informa "nota parcial: X% dos pesos avaliados". Faixas: ≥80 Excelente · 60–79 Boa · 40–59 Atenção · <40 Crítica.

Observações de método:
- Sem dívidas cadastradas, o componente Dívidas pontua 100% (dado válido: 0% de comprometimento).
- Fatura de cartão NÃO é dívida; entra como despesa. Pagamentos de dívida também são despesa.
- Receita não recorrente (13º, restituição) distorce a média; a janela de 3 meses atenua, não elimina.

## Animações e feedback
Contador animado da nota (easeOutCubic, 0,9 s); confete + vibração ao cruzar a nota 80 para cima e ao alcançar uma meta. Desligados com "reduzir movimento" do sistema (valor final imediato) e confete também no Modo leve.
Confete da nota: dispara quando a última nota exibida na tela Saúde era <80 (ou inexistente) e a atual é ≥80.

## Limitações conhecidas
- Pesos/metas por aparelho até a etapa de nuvem.
- O histórico da nota ao longo dos meses não é guardado (só a última).
