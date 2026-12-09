'use client';

import React, { useCallback, useMemo, useState } from 'react';
import type { Empresa } from '@/lib/fiscal/perfil-tributario';
import {
  calcularParcelasCreditoEstoquePr,
  criarAjusteE111Pr020081,
  gerarRegistrosEfdPr,
  type AjusteE111PrInput,
  type ValorDeclaratorioE115PrInput,
} from '@/lib/fiscal/exportador-efd-pr';
import {
  criarCenarioDemonstrativoAdrcstPr,
  gerarArquivoAdrcstPr,
} from '@/lib/fiscal/exportador-adrcst-pr';

export interface ExportadoresFiscaisPrCardProps {
  empresaAtiva?: Empresa | null;
}

type AbaExportadorPr = 'efd' | 'adrcst';

function fmtBrl(valor: number): string {
  return valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function baixarTxtSemBom(nomeArquivo: string, conteudoTxt: string): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const blob = new Blob([conteudoTxt], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nomeArquivo;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function ExportadoresFiscaisPrCard({ empresaAtiva }: ExportadoresFiscaisPrCardProps) {
  const [abaAtiva, setAbaAtiva] = useState<AbaExportadorPr>('efd');
  const [competencia, setCompetencia] = useState<string>('2026-07');
  const [valorEstoqueSt, setValorEstoqueSt] = useState<string>('10000.00');
  const [numeroParcelaEstoque, setNumeroParcelaEstoque] = useState<1 | 2 | 3 | 4 | 5 | 6>(1);

  const [ajustesE111, setAjustesE111] = useState<AjusteE111PrInput[]>(() => [
    criarAjusteE111Pr020081({ valorTotalEstoqueIcms: 10000, numeroParcela: 1 }),
  ]);

  const [codE115, setCodE115] = useState<string>('PR830001');
  const [valorE115, setValorE115] = useState<string>('1250.00');
  const [descrE115, setDescrE115] = useState<string>(
    'Diferimento parcial Art. 28 Anexo VIII RICMS/PR'
  );
  const [valoresE115, setValoresE115] = useState<ValorDeclaratorioE115PrInput[]>([
    {
      codigoInformacao: 'PR830001',
      valor: 1250,
      descricaoComplementar: 'Diferimento parcial Art. 28 Anexo VIII RICMS/PR',
    },
  ]);

  const [qtdB2cItem1, setQtdB2cItem1] = useState<string>('80');
  const [precoB2cItem1, setPrecoB2cItem1] = useState<string>('18.00');
  const [qtdInterItem1, setQtdInterItem1] = useState<string>('30');
  const [aliqFecopItem2, setAliqFecopItem2] = useState<string>('2.00');
  const [feedbackStatus, setFeedbackStatus] = useState<string>('');

  const cnpjEmpresa = empresaAtiva?.cnpj || '12345678000195';
  const ieEmpresa = empresaAtiva?.inscricaoEstadual || '9012345678';

  const simulacaoParcelas = useMemo(
    () =>
      calcularParcelasCreditoEstoquePr(
        valorEstoqueSt.replace(',', '.'),
        numeroParcelaEstoque
      ),
    [valorEstoqueSt, numeroParcelaEstoque]
  );

  const resultadoAdrcst = useMemo(() => {
    const base = criarCenarioDemonstrativoAdrcstPr(empresaAtiva, competencia);
    const qB2c = Number(qtdB2cItem1.replace(',', '.'));
    const pB2c = Number(precoB2cItem1.replace(',', '.'));
    const qInter = Number(qtdInterItem1.replace(',', '.'));
    const fItem2 = Number(aliqFecopItem2.replace(',', '.'));

    if (base.itens[0]) {
      if (base.itens[0].saidasB2c1210?.[0]) {
        base.itens[0].saidasB2c1210[0].qtd = Number.isFinite(qB2c) && qB2c > 0 ? qB2c : 0;
        base.itens[0].saidasB2c1210[0].vlUnitEfetivo =
          Number.isFinite(pB2c) && pB2c > 0 ? pB2c : 0;
      }
      if (base.itens[0].saidasInter1310?.[0]) {
        base.itens[0].saidasInter1310[0].qtd = Number.isFinite(qInter) && qInter >= 0 ? qInter : 0;
      }
    }
    if (base.itens[1]) {
      base.itens[1].aliqFecopItemPct = Number.isFinite(fItem2) && fItem2 >= 0 ? fItem2 : 0;
      base.itens[1].indFecop = base.itens[1].aliqFecopItemPct > 0 ? '1' : '0';
    }

    return gerarArquivoAdrcstPr(base);
  }, [empresaAtiva, competencia, qtdB2cItem1, precoB2cItem1, qtdInterItem1, aliqFecopItem2]);

  const resultadoEfd = useMemo(
    () =>
      gerarRegistrosEfdPr({
        competenciaYYYYMM: competencia,
        cnpj: cnpjEmpresa,
        ie: ieEmpresa,
        ajustesE111,
        valoresDeclaratoriosE115: valoresE115,
        agregarE115PorCodigo: true,
      }),
    [competencia, cnpjEmpresa, ieEmpresa, ajustesE111, valoresE115]
  );

  const handleAdicionarParcelaPr020081 = useCallback(() => {
    const novo = criarAjusteE111Pr020081({
      valorTotalEstoqueIcms: valorEstoqueSt.replace(',', '.'),
      numeroParcela: numeroParcelaEstoque,
    });
    setAjustesE111((prev) => [...prev, novo]);
    setFeedbackStatus(
      `Ajuste PR020081 (parcela ${numeroParcelaEstoque}/6) adicionado: ${fmtBrl(Number(novo.valor))}.`
    );
  }, [valorEstoqueSt, numeroParcelaEstoque]);

  const handleImportarPr020211Adrcst = useCallback(() => {
    const sug = resultadoAdrcst.sugestaoE111Pr020211;
    if (!sug) {
      setFeedbackStatus('Nenhum saldo positivo a recuperar/ressarcir no ADRC-ST atual.');
      return;
    }
    setAjustesE111((prev) => [
      ...prev.filter((a) => a.codigoAjuste !== 'PR020211'),
      sug,
    ]);
    setAbaAtiva('efd');
    setFeedbackStatus(
      `Sugestão E111 PR020211 (${fmtBrl(Number(sug.valor))}) importada do ADRC-ST PR v1.3.`
    );
  }, [resultadoAdrcst.sugestaoE111Pr020211]);

  const handleAdicionarE115 = useCallback(() => {
    const numVal = Number(valorE115.replace(',', '.'));
    setValoresE115((prev) => [
      ...prev,
      {
        codigoInformacao: codE115,
        valor: Number.isFinite(numVal) ? numVal : 0,
        descricaoComplementar: descrE115,
      },
    ]);
    setFeedbackStatus(`Valor declaratório E115 ${codE115.toUpperCase()} adicionado.`);
  }, [codE115, valorE115, descrE115]);

  const handleCarregarCenarioDemoAdrcst = useCallback(() => {
    setQtdB2cItem1('80');
    setPrecoB2cItem1('18.00');
    setQtdInterItem1('30');
    setAliqFecopItem2('2.00');
    setFeedbackStatus('Cenário demonstrativo ADRC-ST PR v1.3 (com FECOP Anexo XII) carregado.');
  }, []);

  const handleBaixarEfd = useCallback(() => {
    baixarTxtSemBom(resultadoEfd.nomeArquivoSugerido, resultadoEfd.conteudoTxt);
    setFeedbackStatus(
      `Arquivo ${resultadoEfd.nomeArquivoSugerido} gerado (sem UTF-8 BOM, CRLF estrito).`
    );
  }, [resultadoEfd.nomeArquivoSugerido, resultadoEfd.conteudoTxt]);

  const handleBaixarAdrcst = useCallback(() => {
    baixarTxtSemBom(resultadoAdrcst.nomeArquivoSugerido, resultadoAdrcst.conteudoTxt);
    setFeedbackStatus(
      `Arquivo ${resultadoAdrcst.nomeArquivoSugerido} gerado (${resultadoAdrcst.totalLinhas} linhas, sem BOM, CRLF).`
    );
  }, [resultadoAdrcst.nomeArquivoSugerido, resultadoAdrcst.conteudoTxt, resultadoAdrcst.totalLinhas]);

  return (
    <div
      data-testid="card-exportadores-fiscais-pr"
      className="card"
      style={{
        marginTop: '14px',
        padding: '16px',
        border: '1px solid var(--border-subtle)',
        borderRadius: '10px',
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '10px',
          marginBottom: '12px',
        }}
      >
        <div>
          <h3 style={{ margin: 0, fontSize: 15 }}>
            Exportadores Fiscais Estruturados do Paraná (EFD-ICMS/IPI PR &amp; ADRC-ST v1.3)
          </h3>
          <div className="small" style={{ color: 'var(--text-muted)', marginTop: 2 }}>
            Padrão PVA / Receita Estadual-PR: texto sem UTF-8 BOM, terminação CRLF, precisão ADR003 (DecimalHalfEven).
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <label htmlFor="efd-pr-competencia" className="small" style={{ fontWeight: 600 }}>
            Competência:
          </label>
          <input
            id="efd-pr-competencia"
            data-testid="input-competencia-exportadores-pr"
            type="text"
            value={competencia}
            onChange={(e) => setCompetencia(e.target.value)}
            placeholder="YYYY-MM"
            style={{ width: 110, minHeight: '44px', padding: '6px 8px' }}
          />
        </div>
      </div>

      <div
        role="tablist"
        aria-label="Exportadores Fiscais do Paraná"
        style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '14px' }}
      >
        <button
          type="button"
          role="tab"
          id="tab-exportador-efd-pr"
          data-testid="tab-exportador-efd-pr"
          aria-selected={abaAtiva === 'efd'}
          aria-controls="panel-exportador-efd-pr"
          className={abaAtiva === 'efd' ? 'st-btn-primary st-touch-target' : 'st-btn-secondary st-touch-target'}
          style={{ minHeight: '44px', padding: '8px 14px' }}
          onClick={() => setAbaAtiva('efd')}
        >
          EFD-ICMS/IPI PR (E111 / E115)
        </button>
        <button
          type="button"
          role="tab"
          id="tab-exportador-adrcst-pr"
          data-testid="tab-exportador-adrcst-pr"
          aria-selected={abaAtiva === 'adrcst'}
          aria-controls="panel-exportador-adrcst-pr"
          className={abaAtiva === 'adrcst' ? 'st-btn-primary st-touch-target' : 'st-btn-secondary st-touch-target'}
          style={{ minHeight: '44px', padding: '8px 14px' }}
          onClick={() => setAbaAtiva('adrcst')}
        >
          ADRC-ST PR v1.3 (0000..9999)
        </button>
      </div>

      {abaAtiva === 'efd' && (
        <div
          id="panel-exportador-efd-pr"
          role="tabpanel"
          aria-labelledby="tab-exportador-efd-pr"
          data-testid="panel-exportador-efd-pr"
        >
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
              gap: '10px',
              marginBottom: '12px',
            }}
          >
            <div style={{ padding: '10px', border: '1px solid var(--border-subtle)', borderRadius: '8px' }}>
              <strong style={{ fontSize: 13 }}>Simulador E111 · PR020081 (6 Parcelas Estoque ST)</strong>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: 8, alignItems: 'flex-end' }}>
                <div>
                  <label htmlFor="efd-pr-estoque-total" className="small" style={{ display: 'block' }}>
                    ICMS Estoque Total (R$)
                  </label>
                  <input
                    id="efd-pr-estoque-total"
                    data-testid="input-estoque-pr020081"
                    type="text"
                    value={valorEstoqueSt}
                    onChange={(e) => setValorEstoqueSt(e.target.value)}
                    style={{ width: 130, minHeight: '44px', padding: '6px 8px' }}
                  />
                </div>
                <div>
                  <label htmlFor="efd-pr-parcela" className="small" style={{ display: 'block' }}>
                    Parcela (1..6)
                  </label>
                  <select
                    id="efd-pr-parcela"
                    data-testid="select-parcela-pr020081"
                    value={numeroParcelaEstoque}
                    onChange={(e) =>
                      setNumeroParcelaEstoque(Number(e.target.value) as 1 | 2 | 3 | 4 | 5 | 6)
                    }
                    style={{ minHeight: '44px', padding: '6px 8px' }}
                  >
                    <option value={1}>1/6</option>
                    <option value={2}>2/6</option>
                    <option value={3}>3/6</option>
                    <option value={4}>4/6</option>
                    <option value={5}>5/6</option>
                    <option value={6}>6/6 (Ajuste)</option>
                  </select>
                </div>
                <button
                  type="button"
                  data-testid="btn-adicionar-pr020081"
                  className="mini st-touch-target"
                  style={{ minHeight: '44px', padding: '6px 12px' }}
                  onClick={handleAdicionarParcelaPr020081}
                >
                  + Adicionar PR020081
                </button>
              </div>
              <div className="small tabular-nums" style={{ marginTop: 6, color: 'var(--text-muted)' }}>
                Parcela {numeroParcelaEstoque}/6: <strong>{fmtBrl(simulacaoParcelas.parcelaSelecionada?.valor ?? 0)}</strong> · Soma 6 parcelas: <strong>{fmtBrl(simulacaoParcelas.somaParcelas)}</strong>
              </div>
            </div>

            <div style={{ padding: '10px', border: '1px solid var(--border-subtle)', borderRadius: '8px' }}>
              <strong style={{ fontSize: 13 }}>Valor Declaratório E115 (Tabela 5.2 PR)</strong>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: 8, alignItems: 'flex-end' }}>
                <div>
                  <label htmlFor="efd-pr-cod-e115" className="small" style={{ display: 'block' }}>
                    Código PRxxxxxx
                  </label>
                  <input
                    id="efd-pr-cod-e115"
                    data-testid="input-cod-e115"
                    type="text"
                    value={codE115}
                    onChange={(e) => setCodE115(e.target.value)}
                    style={{ width: 110, minHeight: '44px', padding: '6px 8px' }}
                  />
                </div>
                <div>
                  <label htmlFor="efd-pr-vl-e115" className="small" style={{ display: 'block' }}>
                    Valor (R$)
                  </label>
                  <input
                    id="efd-pr-vl-e115"
                    data-testid="input-valor-e115"
                    type="text"
                    value={valorE115}
                    onChange={(e) => setValorE115(e.target.value)}
                    style={{ width: 110, minHeight: '44px', padding: '6px 8px' }}
                  />
                </div>
                <div style={{ flex: 1, minWidth: 140 }}>
                  <label htmlFor="efd-pr-descr-e115" className="small" style={{ display: 'block' }}>
                    Descrição Complementar
                  </label>
                  <input
                    id="efd-pr-descr-e115"
                    data-testid="input-descr-e115"
                    type="text"
                    value={descrE115}
                    onChange={(e) => setDescrE115(e.target.value)}
                    style={{ width: '100%', minHeight: '44px', padding: '6px 8px' }}
                  />
                </div>
                <button
                  type="button"
                  data-testid="btn-adicionar-e115"
                  className="mini st-touch-target"
                  style={{ minHeight: '44px', padding: '6px 12px' }}
                  onClick={handleAdicionarE115}
                >
                  + Adicionar E115
                </button>
              </div>
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '8px',
              marginBottom: '8px',
            }}
          >
            <span
              data-testid="badge-validacao-efd-pr"
              className="small"
              style={{
                padding: '4px 10px',
                borderRadius: 6,
                fontWeight: 600,
                background: resultadoEfd.validacao.valido ? 'rgba(16,185,129,0.14)' : 'rgba(239,68,68,0.14)',
                color: resultadoEfd.validacao.valido ? 'var(--ok)' : 'var(--danger, #dc2626)',
              }}
            >
              {resultadoEfd.validacao.valido
                ? `Validação Estrutural OK (${resultadoEfd.totalE111} E111 · ${resultadoEfd.totalE115} E115 · CRLF · Sem BOM)`
                : `Erros Estruturais (${resultadoEfd.validacao.erros.length}): ${resultadoEfd.validacao.erros[0]?.mensagem || ''}`}
            </span>

            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <button
                type="button"
                data-testid="btn-importar-pr020211-adrcst"
                className="st-btn-secondary st-touch-target"
                style={{ minHeight: '44px', padding: '8px 12px' }}
                onClick={handleImportarPr020211Adrcst}
              >
                Importar PR020211 do ADRC-ST
              </button>
              <button
                type="button"
                data-testid="btn-baixar-efd-pr"
                className="st-btn-primary st-touch-target"
                style={{ minHeight: '44px', padding: '8px 14px' }}
                onClick={handleBaixarEfd}
              >
                ⬇ Baixar {resultadoEfd.nomeArquivoSugerido}
              </button>
            </div>
          </div>

          <pre
            data-testid="preview-efd-pr"
            style={{
              margin: 0,
              padding: '10px',
              borderRadius: '6px',
              background: 'var(--bg-subtle, rgba(15,23,42,0.04))',
              border: '1px solid var(--border-subtle)',
              fontSize: 11.5,
              overflowX: 'auto',
              maxHeight: 180,
            }}
          >
            {resultadoEfd.conteudoTxt || '(Sem registros)'}
          </pre>
        </div>
      )}

      {abaAtiva === 'adrcst' && (
        <div
          id="panel-exportador-adrcst-pr"
          role="tabpanel"
          aria-labelledby="tab-exportador-adrcst-pr"
          data-testid="panel-exportador-adrcst-pr"
        >
          <div
            style={{
              display: 'flex',
              gap: '10px',
              flexWrap: 'wrap',
              alignItems: 'flex-end',
              marginBottom: '12px',
            }}
          >
            <button
              type="button"
              data-testid="btn-carregar-demo-adrcst"
              className="st-btn-secondary st-touch-target"
              style={{ minHeight: '44px', padding: '8px 12px' }}
              onClick={handleCarregarCenarioDemoAdrcst}
            >
              Carregar Cenário Demonstrativo PR
            </button>

            <div>
              <label htmlFor="adrcst-qtd-b2c" className="small" style={{ display: 'block' }}>
                Qtd Saída B2C (1210)
              </label>
              <input
                id="adrcst-qtd-b2c"
                data-testid="input-adrcst-qtd-b2c"
                type="text"
                value={qtdB2cItem1}
                onChange={(e) => setQtdB2cItem1(e.target.value)}
                style={{ width: 110, minHeight: '44px', padding: '6px 8px' }}
              />
            </div>

            <div>
              <label htmlFor="adrcst-preco-b2c" className="small" style={{ display: 'block' }}>
                Preço B2C (R$)
              </label>
              <input
                id="adrcst-preco-b2c"
                data-testid="input-adrcst-preco-b2c"
                type="text"
                value={precoB2cItem1}
                onChange={(e) => setPrecoB2cItem1(e.target.value)}
                style={{ width: 100, minHeight: '44px', padding: '6px 8px' }}
              />
            </div>

            <div>
              <label htmlFor="adrcst-qtd-inter" className="small" style={{ display: 'block' }}>
                Qtd Interestadual (1310)
              </label>
              <input
                id="adrcst-qtd-inter"
                data-testid="input-adrcst-qtd-inter"
                type="text"
                value={qtdInterItem1}
                onChange={(e) => setQtdInterItem1(e.target.value)}
                style={{ width: 120, minHeight: '44px', padding: '6px 8px' }}
              />
            </div>

            <div>
              <label htmlFor="adrcst-fecop-pct" className="small" style={{ display: 'block' }}>
                Alíq. FECOP Item 2 (%)
              </label>
              <input
                id="adrcst-fecop-pct"
                data-testid="input-adrcst-fecop-pct"
                type="text"
                value={aliqFecopItem2}
                onChange={(e) => setAliqFecopItem2(e.target.value)}
                style={{ width: 100, minHeight: '44px', padding: '6px 8px' }}
              />
            </div>
          </div>

          <div
            data-testid="resumo-9000-adrcst-pr"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
              gap: '8px',
              marginBottom: '12px',
            }}
          >
            <div style={{ padding: '8px 10px', border: '1px solid var(--border-subtle)', borderRadius: 6 }}>
              <div className="small" style={{ color: 'var(--text-muted)' }}>Recuperar ST (1200+1500)</div>
              <strong className="mono tabular-nums">{fmtBrl(resultadoAdrcst.resumo9000.vlTotIcmsStRecuperar)}</strong>
            </div>
            <div style={{ padding: '8px 10px', border: '1px solid var(--border-subtle)', borderRadius: 6 }}>
              <div className="small" style={{ color: 'var(--text-muted)' }}>Ressarcir ST (1300)</div>
              <strong className="mono tabular-nums">{fmtBrl(resultadoAdrcst.resumo9000.vlTotIcmsStRessarcir)}</strong>
            </div>
            <div style={{ padding: '8px 10px', border: '1px solid var(--border-subtle)', borderRadius: 6 }}>
              <div className="small" style={{ color: 'var(--text-muted)' }}>Complementar ST (1200)</div>
              <strong className="mono tabular-nums">{fmtBrl(resultadoAdrcst.resumo9000.vlTotIcmsStComplementar)}</strong>
            </div>
            <div style={{ padding: '8px 10px', border: '1px solid var(--border-subtle)', borderRadius: 6 }}>
              <div className="small" style={{ color: 'var(--text-muted)' }}>FECOP Recuperar / Comp.</div>
              <strong className="mono tabular-nums">
                {fmtBrl(resultadoAdrcst.resumo9000.vlTotFecopRecuperar)} / {fmtBrl(resultadoAdrcst.resumo9000.vlTotFecopComplementar)}
              </strong>
            </div>
            <div style={{ padding: '8px 10px', border: '1px solid var(--border-subtle)', borderRadius: 6 }}>
              <div className="small" style={{ color: 'var(--text-muted)' }}>Saldo Líquido 9000</div>
              <strong className="mono tabular-nums">{fmtBrl(resultadoAdrcst.resumo9000.saldoLiquidoStPr)}</strong>
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '8px',
              marginBottom: '8px',
            }}
          >
            <span
              data-testid="badge-validacao-adrcst-pr"
              className="small"
              style={{
                padding: '4px 10px',
                borderRadius: 6,
                fontWeight: 600,
                background: resultadoAdrcst.validacao.valido ? 'rgba(16,185,129,0.14)' : 'rgba(239,68,68,0.14)',
                color: resultadoAdrcst.validacao.valido ? 'var(--ok)' : 'var(--danger, #dc2626)',
              }}
            >
              {resultadoAdrcst.validacao.valido
                ? `Validação Estrutural OK (${resultadoAdrcst.totalLinhas} linhas · Bloco 9999 exato)`
                : `Erros ADRC-ST (${resultadoAdrcst.validacao.erros.length}): ${resultadoAdrcst.validacao.erros[0]?.mensagem || ''}`}
            </span>

            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              {resultadoAdrcst.sugestaoE111Pr020211 && (
                <button
                  type="button"
                  data-testid="btn-enviar-pr020211-efd"
                  className="st-btn-secondary st-touch-target"
                  style={{ minHeight: '44px', padding: '8px 12px' }}
                  onClick={handleImportarPr020211Adrcst}
                >
                  Enviar PR020211 ({fmtBrl(Number(resultadoAdrcst.sugestaoE111Pr020211.valor))}) para EFD
                </button>
              )}
              <button
                type="button"
                data-testid="btn-baixar-adrcst-pr"
                className="st-btn-primary st-touch-target"
                style={{ minHeight: '44px', padding: '8px 14px' }}
                onClick={handleBaixarAdrcst}
              >
                ⬇ Baixar {resultadoAdrcst.nomeArquivoSugerido}
              </button>
            </div>
          </div>

          <pre
            data-testid="preview-adrcst-pr"
            style={{
              margin: 0,
              padding: '10px',
              borderRadius: '6px',
              background: 'var(--bg-subtle, rgba(15,23,42,0.04))',
              border: '1px solid var(--border-subtle)',
              fontSize: 11.5,
              overflowX: 'auto',
              maxHeight: 200,
            }}
          >
            {resultadoAdrcst.conteudoTxt}
          </pre>
        </div>
      )}

      {feedbackStatus && (
        <div
          data-testid="feedback-exportadores-pr"
          role="status"
          aria-live="polite"
          className="small"
          style={{ marginTop: 8, color: 'var(--ok)', fontWeight: 600 }}
        >
          {feedbackStatus}
        </div>
      )}
    </div>
  );
}
