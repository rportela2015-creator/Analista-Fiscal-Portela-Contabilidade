'use client';

import React, { useEffect, useId, useMemo, useState } from 'react';
import { esc } from '@/lib/html';
import type { Dataset, Reforma } from '@/lib/data';
import { DecimalHalfEven } from '@/lib/math/decimal-fiscal';
import {
  LAYOUT_DOMINIO_SISTEMAS_V1,
  LAYOUT_GENERICO_CSV_V1,
  aplicarLayoutImportacaoErp,
  auditarCadastroErpLote,
  gerarDiffRetornoErp,
  verificarReimportacaoErp,
} from '@/lib/fiscal/auditoria-cadastro-erp';
import { aplicarRespostaEmFamilia } from '@/lib/fiscal/fila-perguntas-familia';
import type {
  AprovacaoItemErp,
  ClasseAuditoriaCadastroErp,
  ContextoAuditoriaErp,
  LayoutImportacaoErp,
  LinhaQuarentenaErp,
  ResultadoAuditoriaCadastroErpLote,
  ResultadoDiffRetornoErp,
  ResultadoImportacaoLayoutErp,
  ResultadoVerificacaoReimportacaoErp,
  ValorAtributoFato,
} from '@/lib/types/enquadramento-trivalente';

export interface AuditoriaErpV4PanelProps {
  csvInicial?: string;
  layoutInicialId?: 'LAYOUT_GENERICO_CSV_V1' | 'LAYOUT_DOMINIO_SISTEMAS_V1';
  empresaId?: string;
  empresaNome?: string;
  regimeEmpresa?: string;
  ufJurisdicao?: string;
  dataFatoGerador?: string;
  cenarioAliquotaInicial?: 'TRANSICAO_2027' | 'PLENA_2033';
  datasetNcm?: Dataset | null;
  reforma?: Reforma | null;
}

const CLASSES_AUDITORIA_ORDEM: Array<{
  classe: ClasseAuditoriaCadastroErp;
  rotulo: string;
  sub: string;
  corBadge: string;
}> = [
  {
    classe: 'ERP_MAIS_BENEFICO',
    rotulo: 'P1 Risco · ERP Mais Benéfico',
    sub: 'Autuação / glosa potencial',
    corBadge: 'red',
  },
  {
    classe: 'ERP_MAIS_ONEROSO',
    rotulo: 'P2 Oportunidade · ERP Mais Oneroso',
    sub: 'Economia tributária potencial',
    corBadge: 'blue',
  },
  {
    classe: 'CODIGO_INEXISTENTE_OU_VENCIDO',
    rotulo: 'Código Inexistente / Vencido',
    sub: 'Rejeição DF-e / formal',
    corBadge: 'red',
  },
  {
    classe: 'NCM_SUSPEITA',
    rotulo: 'NCM Suspeita',
    sub: 'Conflito material NCM × descrição',
    corBadge: 'amber',
  },
  {
    classe: 'INDETERMINADO',
    rotulo: 'Indeterminado (Perguntas)',
    sub: 'Requer evidência ou validação',
    corBadge: 'amber',
  },
  {
    classe: 'CONVERGENTE',
    rotulo: 'Convergente',
    sub: 'Aderente ao motor v4',
    corBadge: 'green',
  },
];

function formatarBrl(valor: number): string {
  return (Number.isFinite(valor) ? valor : 0).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });
}

function normalizarRegimeErp(raw?: string): string {
  const s = String(raw ?? '').toUpperCase();
  if (s.includes('HIBRID')) return 'SIMPLES_HIBRIDO';
  if (s.includes('SIMPLES') || s === 'SN' || s === 'MEI') return 'SIMPLES_NACIONAL';
  if (s.includes('PRESUMIDO') || s === 'LP') return 'LUCRO_PRESUMIDO';
  return 'LUCRO_REAL';
}

export function sanitizarCelulaCsvFormula(valor: unknown): string {
  const bruto = String(valor ?? '');
  const protegido = /^[=+\-@\t\r]/.test(bruto) ? `'${bruto}` : bruto;
  return `"${protegido.replace(/"/g, '""')}"`;
}

export function gerarCsvDiffAprovadoSeguro(diff: ResultadoDiffRetornoErp): string {
  const cabecalho = [
    'CHAVE_CANONICA',
    'COD_PRODUTO',
    'DESCRICAO',
    'CLASSE_AUDITORIA',
    'NCM',
    'CST_IBS_CBS',
    'CCLASSTRIB',
    'REDUCAO_PCT',
    'RESPONSAVEL_NOME',
    'RESPONSAVEL_CRC',
    'APROVADO_EM',
    'JUSTIFICATIVA',
    'EVIDENCIA',
  ].join(';');

  const linhas = diff.itensIncluidos.map((item) =>
    [
      item.chaveCanonica,
      item.codigoErp,
      item.descricao,
      item.classeAuditoria,
      item.valoresAprovados.ncm,
      item.valoresAprovados.cstIbsCbs,
      item.valoresAprovados.cClassTrib,
      `${item.valoresAprovados.reducaoPct}%`,
      item.responsavelNome,
      item.responsavelCrc,
      item.aprovadoEmIso,
      item.justificativa,
      item.evidenciaReferencia,
    ]
      .map(sanitizarCelulaCsvFormula)
      .join(';')
  );

  return `\uFEFF${[cabecalho, ...linhas].join('\r\n')}`;
}

export function gerarRelatorioDevolutivoHtmlSeguro(params: {
  empresaNome: string;
  auditoria: ResultadoAuditoriaCadastroErpLote;
  diff: ResultadoDiffRetornoErp;
  quarentena: LinhaQuarentenaErp[];
}): string {
  const { empresaNome, auditoria, diff, quarentena } = params;

  const linhasAprovadasHtml = diff.itensIncluidos
    .map((item) => {
      const altTxt =
        item.alteracoes.map((a) => `${a.campo}: ${a.antes || '—'} -> ${a.depois}`).join(' | ') ||
        'Sem alteração de valores';
      return `<tr>
        <td>${esc(item.codigoErp)}</td>
        <td>${esc(item.descricao)}</td>
        <td>${esc(item.classeAuditoria)}</td>
        <td>${esc(item.valoresAprovados.ncm)}</td>
        <td>${esc(item.valoresAprovados.cstIbsCbs)} / ${esc(item.valoresAprovados.cClassTrib)}</td>
        <td>${esc(altTxt)}</td>
        <td>${esc(item.responsavelNome)} (CRC ${esc(item.responsavelCrc)})</td>
        <td>${esc(item.justificativa)}</td>
        <td>${esc(item.evidenciaReferencia)}</td>
      </tr>`;
    })
    .join('\n');

  const linhasExcluidasHtml = diff.excluidosPorPendencia
    .map(
      (ex) => `<tr>
        <td>${esc(ex.codigoErp)}</td>
        <td>${esc(ex.chaveCanonica)}</td>
        <td>${esc(ex.motivoExclusao)}</td>
      </tr>`
    )
    .join('\n');

  const linhasQuarentenaHtml = quarentena
    .map(
      (q) => `<tr>
        <td>${esc(q.numeroLinha)}</td>
        <td>${esc(q.codigoErpDetectado || '—')}</td>
        <td>${esc(q.motivos.join('; '))}</td>
        <td><code>${esc(q.linhaOriginal)}</code></td>
      </tr>`
    )
    .join('\n');

  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <title>Relatório Devolutivo de Auditoria ERP v4 — ${esc(empresaNome)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; color: #0f172a; margin: 24px; line-height: 1.45; }
    h1, h2 { color: #0f172a; }
    table { width: 100%; border-collapse: collapse; margin: 12px 0 24px; font-size: 12px; }
    th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; }
    th { background: #f1f5f9; }
    .meta { background: #f8fafc; border: 1px solid #e2e8f0; padding: 12px; border-radius: 6px; margin-bottom: 16px; }
  </style>
</head>
<body>
  <h1>Relatório Devolutivo de Auditoria de Cadastro ERP (Motor Fiscal v4)</h1>
  <div class="meta">
    <div><strong>Empresa:</strong> ${esc(empresaNome)}</div>
    <div><strong>Data do Fato Gerador:</strong> ${esc(auditoria.dataFatoGerador)} · <strong>Cenário:</strong> ${esc(auditoria.cenarioAliquota)} (${esc(auditoria.aliquotaReferenciaPct)}%)</div>
    <div><strong>Exposição P1 Risco:</strong> ${esc(formatarBrl(auditoria.materialidadeTotalRiscoReais))} · <strong>Oportunidade P2:</strong> ${esc(formatarBrl(auditoria.materialidadeTotalOportunidadeReais))}</div>
    <div><strong>Hash do Pacote Aprovado:</strong> <code>${esc(diff.pacoteHashSha256)}</code></div>
  </div>

  <h2>1. Itens Aprovados para Carga ERP (${esc(diff.itensIncluidos.length)})</h2>
  <table>
    <thead>
      <tr>
        <th>Código ERP</th><th>Descrição</th><th>Classe</th><th>NCM</th><th>CST / cClassTrib</th><th>Alterações</th><th>Responsável</th><th>Justificativa</th><th>Evidência</th>
      </tr>
    </thead>
    <tbody>${linhasAprovadasHtml || '<tr><td colspan="9">Nenhum item aprovado.</td></tr>'}</tbody>
  </table>

  <h2>2. Itens Excluídos por Pendência (${esc(diff.excluidosPorPendencia.length)})</h2>
  <table>
    <thead><tr><th>Código ERP</th><th>Chave Canônica</th><th>Motivo</th></tr></thead>
    <tbody>${linhasExcluidasHtml || '<tr><td colspan="3">Nenhum item excluído.</td></tr>'}</tbody>
  </table>

  <h2>3. Linhas em Quarentena na Importação (${esc(quarentena.length)})</h2>
  <table>
    <thead><tr><th>Linha</th><th>Código</th><th>Motivos</th><th>Linha Original</th></tr></thead>
    <tbody>${linhasQuarentenaHtml || '<tr><td colspan="4">Nenhuma linha em quarentena.</td></tr>'}</tbody>
  </table>
</body>
</html>`;
}

export function gerarRelatorioDevolutivoMarkdown(params: {
  empresaNome: string;
  auditoria: ResultadoAuditoriaCadastroErpLote;
  diff: ResultadoDiffRetornoErp;
  quarentena: LinhaQuarentenaErp[];
}): string {
  const { empresaNome, auditoria, diff, quarentena } = params;
  const secAprovados = diff.itensIncluidos.length
    ? diff.itensIncluidos
        .map(
          (i) =>
            `- **${i.codigoErp}** (${i.descricao}) | Classe: ${i.classeAuditoria} | NCM ${i.valoresAprovados.ncm} | ${i.valoresAprovados.cstIbsCbs}/${i.valoresAprovados.cClassTrib} | Resp: ${i.responsavelNome} (CRC ${i.responsavelCrc}) | Justificativa: ${i.justificativa}`
        )
        .join('\n')
    : '_Nenhum item aprovado._';

  const secExcluidos = diff.excluidosPorPendencia.length
    ? diff.excluidosPorPendencia
        .map((e) => `- **${e.codigoErp}**: ${e.motivoExclusao}`)
        .join('\n')
    : '_Nenhum item excluído._';

  const secQuarentena = quarentena.length
    ? quarentena
        .map((q) => `- Linha ${q.numeroLinha} (${q.codigoErpDetectado || 'S/C'}): ${q.motivos.join('; ')}`)
        .join('\n')
    : '_Nenhuma linha em quarentena._';

  return [
    `# Relatório Devolutivo — Auditoria de Cadastro ERP v4 (${empresaNome})`,
    '',
    `- Data fato gerador: ${auditoria.dataFatoGerador} | Cenário: ${auditoria.cenarioAliquota} (${auditoria.aliquotaReferenciaPct}%)`,
    `- Exposição P1 Risco: ${formatarBrl(auditoria.materialidadeTotalRiscoReais)} | Oportunidade P2: ${formatarBrl(auditoria.materialidadeTotalOportunidadeReais)}`,
    `- Hash do Pacote Aprovado: \`${diff.pacoteHashSha256}\``,
    '',
    `## 1. Itens Aprovados (${diff.itensIncluidos.length})`,
    secAprovados,
    '',
    `## 2. Itens Excluídos por Pendência (${diff.excluidosPorPendencia.length})`,
    secExcluidos,
    '',
    `## 3. Linhas em Quarentena (${quarentena.length})`,
    secQuarentena,
  ].join('\n');
}

function dispararDownload(conteudo: string, nomeArquivo: string, mime: string) {
  if (typeof window === 'undefined' || !window.URL?.createObjectURL) return;
  const blob = new Blob([conteudo], { type: mime });
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nomeArquivo;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => window.URL.revokeObjectURL(url), 1000);
}

export default function AuditoriaErpV4Panel({
  csvInicial = '',
  layoutInicialId = 'LAYOUT_GENERICO_CSV_V1',
  empresaId = 'EMP-ATIVA',
  empresaNome = 'Empresa Ativa',
  regimeEmpresa = 'LUCRO_REAL',
  ufJurisdicao = 'PR',
  dataFatoGerador = '2027-03-01',
  cenarioAliquotaInicial = 'TRANSICAO_2027',
  datasetNcm = null,
  reforma = null,
}: AuditoriaErpV4PanelProps) {
  // TODOS OS HOOKS NO TOPO ABSOLUTO (scripts/hookcheck.mjs)
  const rawId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const [csvTexto, setCsvTexto] = useState<string>(csvInicial);
  const [layoutId, setLayoutId] = useState<'LAYOUT_GENERICO_CSV_V1' | 'LAYOUT_DOMINIO_SISTEMAS_V1'>(
    layoutInicialId
  );
  const [cenarioAliquota, setCenarioAliquota] = useState<'TRANSICAO_2027' | 'PLENA_2033'>(
    cenarioAliquotaInicial
  );
  const [filtroClasse, setFiltroClasse] = useState<'TODAS' | ClasseAuditoriaCadastroErp>('TODAS');
  const [quarentenaAberta, setQuarentenaAberta] = useState<boolean>(false);
  const [atributosPorItem, setAtributosPorItem] = useState<
    Record<string, Record<string, ValorAtributoFato>>
  >({});
  const [rascunhoPerguntas, setRascunhoPerguntas] = useState<
    Record<
      string,
      {
        codigoOpcao: string;
        tipoEvidencia: 'NENHUMA' | 'DOCUMENTAL' | 'CONSULTA_OFICIAL';
        referencia: string;
      }
    >
  >({});
  const [aprovacoesPorChave, setAprovacoesPorChave] = useState<Record<string, AprovacaoItemErp>>({});
  const [responsavelNome, setResponsavelNome] = useState<string>('');
  const [responsavelCrc, setResponsavelCrc] = useState<string>('');
  const [justificativaPadrao, setJustificativaPadrao] = useState<string>(
    'Revisão cadastral v4 validada contra matriz LC 214/2025 e NCM vigente.'
  );
  const [evidenciaPadrao, setEvidenciaPadrao] = useState<string>('');
  const [csvReimportacao, setCsvReimportacao] = useState<string>('');
  const [resultadoReimportacao, setResultadoReimportacao] =
    useState<ResultadoVerificacaoReimportacaoErp | null>(null);
  const [feedbackStatus, setFeedbackStatus] = useState<string>('');
  const [ultimoCsvExportado, setUltimoCsvExportado] = useState<string>('');
  const [ultimoHtmlExportado, setUltimoHtmlExportado] = useState<string>('');
  const [ultimoMarkdownExportado, setUltimoMarkdownExportado] = useState<string>('');

  useEffect(() => {
    if (csvInicial) {
      setCsvTexto(csvInicial);
    }
  }, [csvInicial]);

  const layoutSelecionado = useMemo<LayoutImportacaoErp>(
    () =>
      layoutId === 'LAYOUT_DOMINIO_SISTEMAS_V1'
        ? LAYOUT_DOMINIO_SISTEMAS_V1
        : LAYOUT_GENERICO_CSV_V1,
    [layoutId]
  );

  const importacao = useMemo<ResultadoImportacaoLayoutErp>(
    () =>
      aplicarLayoutImportacaoErp(csvTexto, {
        empresaId,
        layout: layoutSelecionado,
        dataFatoGeradorDefault: dataFatoGerador,
      }),
    [csvTexto, empresaId, layoutSelecionado, dataFatoGerador]
  );

  const itensComAtributos = useMemo(
    () =>
      importacao.itensValidos.map((item) => {
        const extra = atributosPorItem[item.chaveCanonica];
        if (!extra) return item;
        return {
          ...item,
          atributosFato: {
            ...(item.atributosFato || {}),
            ...extra,
          },
        };
      }),
    [importacao.itensValidos, atributosPorItem]
  );

  const ncmMapa = useMemo(() => {
    if (!datasetNcm?.byD8 || datasetNcm.byD8.size === 0) return undefined;
    return new Set<string>(datasetNcm.byD8.keys());
  }, [datasetNcm]);

  const reformaMapa = useMemo(() => {
    if (!reforma?.classificacoes || reforma.classificacoes.length === 0) return undefined;
    const mapa = new Map<string, { c: string; cst: string; tt?: string; red?: boolean }>();
    for (const item of reforma.classificacoes) {
      mapa.set(item.c, { c: item.c, cst: item.cst, tt: item.tt, red: item.red });
    }
    return mapa;
  }, [reforma]);

  const contextoAuditoria = useMemo<ContextoAuditoriaErp>(
    () => ({
      empresaId,
      regimeEmpresa: normalizarRegimeErp(regimeEmpresa),
      jurisdicao: ufJurisdicao || 'PR',
      dataFatoGerador,
      cenarioAliquota,
      ncmMapa,
      reformaMapa,
      datasetNcm,
    }),
    [empresaId, regimeEmpresa, ufJurisdicao, dataFatoGerador, cenarioAliquota, ncmMapa, reformaMapa, datasetNcm]
  );

  const auditoria = useMemo<ResultadoAuditoriaCadastroErpLote>(
    () => auditarCadastroErpLote(itensComAtributos, contextoAuditoria),
    [itensComAtributos, contextoAuditoria]
  );

  const materialidadePorClasse = useMemo(() => {
    const somas: Record<ClasseAuditoriaCadastroErp, InstanceType<typeof DecimalHalfEven>> = {
      ERP_MAIS_BENEFICO: new DecimalHalfEven(0),
      ERP_MAIS_ONEROSO: new DecimalHalfEven(0),
      CODIGO_INEXISTENTE_OU_VENCIDO: new DecimalHalfEven(0),
      NCM_SUSPEITA: new DecimalHalfEven(0),
      INDETERMINADO: new DecimalHalfEven(0),
      CONVERGENTE: new DecimalHalfEven(0),
    };
    for (const it of auditoria.itensOrdenados) {
      somas[it.classe] = somas[it.classe].plus(
        new DecimalHalfEven(it.materialidadeFinanceiraReais)
      );
    }
    return {
      ERP_MAIS_BENEFICO: somas.ERP_MAIS_BENEFICO.toDecimalPlaces(2).toNumber(),
      ERP_MAIS_ONEROSO: somas.ERP_MAIS_ONEROSO.toDecimalPlaces(2).toNumber(),
      CODIGO_INEXISTENTE_OU_VENCIDO: somas.CODIGO_INEXISTENTE_OU_VENCIDO.toDecimalPlaces(2).toNumber(),
      NCM_SUSPEITA: somas.NCM_SUSPEITA.toDecimalPlaces(2).toNumber(),
      INDETERMINADO: somas.INDETERMINADO.toDecimalPlaces(2).toNumber(),
      CONVERGENTE: somas.CONVERGENTE.toDecimalPlaces(2).toNumber(),
    };
  }, [auditoria]);

  const itensVisiveis = useMemo(
    () =>
      filtroClasse === 'TODAS'
        ? auditoria.itensOrdenados
        : auditoria.itensOrdenados.filter((i) => i.classe === filtroClasse),
    [auditoria.itensOrdenados, filtroClasse]
  );

  const diffAprovado = useMemo<ResultadoDiffRetornoErp>(
    () =>
      gerarDiffRetornoErp(auditoria, Object.values(aprovacoesPorChave), {
        layoutDestino: layoutSelecionado.layoutId,
        geradoEmIso: `${dataFatoGerador}T12:00:00Z`,
      }),
    [auditoria, aprovacoesPorChave, layoutSelecionado.layoutId, dataFatoGerador]
  );

  const layoutSelectId = `${rawId}-layout-erp`;
  const cenarioSelectId = `${rawId}-cenario-aliquota`;
  const csvTextareaId = `${rawId}-csv-erp`;
  const fileUploadId = `${rawId}-file-erp`;
  const quarentenaPanelId = `${rawId}-quarentena-panel`;
  const respNomeId = `${rawId}-resp-nome`;
  const respCrcId = `${rawId}-resp-crc`;
  const justId = `${rawId}-justificativa`;
  const evidId = `${rawId}-evidencia`;
  const reimpTextareaId = `${rawId}-reimportacao`;

  const handleUploadCsvArquivo = async (file: File | null) => {
    if (!file) return;
    const text = await file.text();
    setCsvTexto(text);
    setFeedbackStatus(`Planilha "${file.name}" carregada na Auditoria ERP v4.`);
  };

  const handleAplicarPerguntaFamilia = (perguntaId: string) => {
    const pergunta = auditoria.filaPerguntasAdaptativas.find((p) => p.perguntaId === perguntaId);
    if (!pergunta) return;
    const familia = auditoria.familiasPerguntas.find((f) => f.familiaId === pergunta.familiaId);
    if (!familia) return;

    const rasc = rascunhoPerguntas[perguntaId] ?? {
      codigoOpcao: pergunta.opcoesPermitidas[0]?.codigo || 'NAO_SEI',
      tipoEvidencia: 'NENHUMA',
      referencia: '',
    };
    const opc =
      pergunta.opcoesPermitidas.find((o) => o.codigo === rasc.codigoOpcao) ??
      pergunta.opcoesPermitidas[0];
    if (!opc) return;

    const evidenciaAnexada =
      rasc.tipoEvidencia !== 'NENHUMA' && rasc.referencia.trim().length > 0
        ? {
            tipo: rasc.tipoEvidencia,
            referencia: rasc.referencia.trim(),
            validadoPor: responsavelNome.trim() || 'Contador Responsável',
            timestampIso: new Date().toISOString(),
          }
        : null;

    const res = aplicarRespostaEmFamilia(familia, {
      atributo: pergunta.atributo,
      codigoOpcao: opc.codigo,
      valor: opc.valor,
      evidenciaAnexada,
      evidenciaMinimaExigida: pergunta.evidenciaMinima,
    });

    setAtributosPorItem((prev) => {
      const next = { ...prev };
      const prov = res.provenienciaAplicada;
      for (const atu of res.itensAtualizados) {
        const valorFato: ValorAtributoFato =
          prov === 'DESCONHECIDO'
            ? { valor: 'U', proveniencia: 'DESCONHECIDO', fonte: 'RESPOSTA_NAO_SEI' }
            : {
                valor: opc.valor,
                proveniencia: prov,
                fonte:
                  prov === 'COMPROVADO'
                    ? evidenciaAnexada?.referencia || 'EVIDENCIA_ANEXADA'
                    : 'DECLARACAO_USUARIO_SEM_PROVA',
              };
        next[atu.itemId] = {
          ...(next[atu.itemId] || {}),
          [pergunta.atributo]: valorFato,
        };
      }
      return next;
    });

    setFeedbackStatus(
      `Pergunta "${pergunta.atributo}" aplicada na família ${familia.familiaId}: proveniência ${res.provenienciaAplicada} (${res.resumoStatus.AUTO} AUTO, ${res.resumoStatus.CONDICIONADA} CONDICIONADA).`
    );
  };

  const handleToggleAprovarItem = (chaveCanonica: string, codigoErp: string) => {
    const existente = aprovacoesPorChave[chaveCanonica];
    if (existente?.statusAprovacao === 'APROVADO') {
      setAprovacoesPorChave((prev) => {
        const next = { ...prev };
        delete next[chaveCanonica];
        return next;
      });
      setFeedbackStatus(`Aprovação removida para ${codigoErp}.`);
      return;
    }

    const agoraIso = new Date().toISOString();
    setAprovacoesPorChave((prev) => ({
      ...prev,
      [chaveCanonica]: {
        chaveCanonica,
        codigoErp,
        statusAprovacao: 'APROVADO',
        responsavelNome: responsavelNome.trim(),
        responsavelCrc: responsavelCrc.trim(),
        aprovadoEmIso: agoraIso,
        justificativa: justificativaPadrao.trim(),
        evidenciaReferencia: evidenciaPadrao.trim() || undefined,
      },
    }));
    setFeedbackStatus(`Aprovação registrada para ${codigoErp}.`);
  };

  const handleAprovarElegiveisEmLote = () => {
    if (!responsavelNome.trim() || !responsavelCrc.trim() || !justificativaPadrao.trim()) {
      setFeedbackStatus(
        'Informe Nome do Responsável, CRC e Justificativa antes de aprovar itens para o retorno ERP.'
      );
      return;
    }
    const agoraIso = new Date().toISOString();
    const novas: Record<string, AprovacaoItemErp> = { ...aprovacoesPorChave };
    let qtdAprovados = 0;

    for (const item of auditoria.itensOrdenados) {
      const temProvaExplicita = Boolean(evidenciaPadrao.trim());
      if (item.sugestaoMotor.statusDecisao === 'AUTO' || temProvaExplicita) {
        novas[item.chaveCanonica] = {
          chaveCanonica: item.chaveCanonica,
          codigoErp: item.codigoErp,
          statusAprovacao: 'APROVADO',
          responsavelNome: responsavelNome.trim(),
          responsavelCrc: responsavelCrc.trim(),
          aprovadoEmIso: agoraIso,
          justificativa: justificativaPadrao.trim(),
          evidenciaReferencia:
            item.sugestaoMotor.statusDecisao === 'AUTO'
              ? evidenciaPadrao.trim() ||
                `MOTOR_V4_AUTO:${item.auditoriaEnquadramento.contextoHash.slice(0, 12)}`
              : evidenciaPadrao.trim(),
        };
        qtdAprovados++;
      }
    }

    setAprovacoesPorChave(novas);
    setFeedbackStatus(
      `${qtdAprovados} item(ns) elegível(is) aprovado(s); itens pendentes sem evidência permaneceram excluídos do Diff.`
    );
  };

  const handleExportarCsvSeguro = () => {
    const csv = gerarCsvDiffAprovadoSeguro(diffAprovado);
    setUltimoCsvExportado(csv);
    dispararDownload(csv, `diff_carga_erp_v4_${empresaId}.csv`, 'text/csv;charset=utf-8;');
    setFeedbackStatus(
      `Diff Carga ERP CSV gerado com ${diffAprovado.dryRun.totalIncluidos} item(ns) aprovado(s).`
    );
  };

  const handleExportarDevolutivoHtml = () => {
    const html = gerarRelatorioDevolutivoHtmlSeguro({
      empresaNome,
      auditoria,
      diff: diffAprovado,
      quarentena: importacao.linhasQuarentena,
    });
    setUltimoHtmlExportado(html);
    dispararDownload(html, `relatorio_devolutivo_erp_v4_${empresaId}.html`, 'text/html;charset=utf-8;');
    setFeedbackStatus('Relatório Devolutivo HTML sanitizado gerado.');
  };

  const handleExportarDevolutivoMarkdown = () => {
    const md = gerarRelatorioDevolutivoMarkdown({
      empresaNome,
      auditoria,
      diff: diffAprovado,
      quarentena: importacao.linhasQuarentena,
    });
    setUltimoMarkdownExportado(md);
    dispararDownload(md, `relatorio_devolutivo_erp_v4_${empresaId}.md`, 'text/markdown;charset=utf-8;');
    setFeedbackStatus('Relatório Devolutivo Markdown gerado.');
  };

  const handleConferirReimportacao = () => {
    const reimp = aplicarLayoutImportacaoErp(csvReimportacao, {
      empresaId,
      layout: layoutSelecionado,
      dataFatoGeradorDefault: dataFatoGerador,
    });
    const res = verificarReimportacaoErp(diffAprovado, reimp);
    setResultadoReimportacao(res);
    setFeedbackStatus(
      res.conforme100Porcento
        ? 'Reimportação 100% CONFERIDA com o pacote aprovado.'
        : `Reimportação com ${res.divergenciasRemanescentes.length} divergência(s) e ${res.itensAusentes.length} ausência(s).`
    );
  };

  return (
    <section
      className="card"
      data-testid="auditoria-erp-v4-panel"
      aria-label="Auditoria v4 de Cadastro ERP: 6 Classes, Famílias e Diff Seguro"
      style={{ marginTop: 16, padding: 16 }}
    >
      {/* 1. CABEÇALHO E SELETOR DE LAYOUT */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          flexWrap: 'wrap',
          gap: 12,
          paddingBottom: 12,
          borderBottom: '1px solid var(--border-subtle)',
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span className="st-context-code">MOTOR v4 · FLUXO B</span>
            <h3 style={{ margin: 0, fontSize: 16, color: 'var(--ink)' }}>
              Auditoria v4 de Cadastro ERP — 6 Classes, Famílias, Quarentena &amp; Diff Aprovado
            </h3>
          </div>
          <p className="hint" style={{ margin: '4px 0 0', fontSize: 12.5 }}>
            Importação com chave canônica isolada por empresa/filial, fila adaptativa de perguntas por família, aprovação com CRC e exportação protegida.
          </p>
        </div>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <div>
            <label htmlFor={layoutSelectId} className="f">
              Layout de Importação ERP
            </label>
            <select
              id={layoutSelectId}
              data-testid="select-layout-erp-v4"
              value={layoutId}
              onChange={(e) =>
                setLayoutId(
                  e.target.value as 'LAYOUT_GENERICO_CSV_V1' | 'LAYOUT_DOMINIO_SISTEMAS_V1'
                )
              }
              style={{ minHeight: '44px' }}
            >
              <option value="LAYOUT_GENERICO_CSV_V1">CSV Genérico (Autodetect ; / , / TAB)</option>
              <option value="LAYOUT_DOMINIO_SISTEMAS_V1">
                Domínio Sistemas / Thomson Reuters (;)
              </option>
            </select>
          </div>

          <div>
            <label htmlFor={cenarioSelectId} className="f">
              Cenário Materialidade
            </label>
            <select
              id={cenarioSelectId}
              value={cenarioAliquota}
              onChange={(e) =>
                setCenarioAliquota(e.target.value as 'TRANSICAO_2027' | 'PLENA_2033')
              }
              style={{ minHeight: '44px' }}
            >
              <option value="TRANSICAO_2027">Transição 2027 (10,50% — 10,4% CBS + 0,1% IBS)</option>
              <option value="PLENA_2033">Plena 2033 (26,50%)</option>
            </select>
          </div>
        </div>
      </div>

      {/* ENTRADA CSV + ARQUIVO + ALERTA LAYOUT + QUARENTENA */}
      <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 12 }}>
          <div>
            <label htmlFor={csvTextareaId} className="f">
              Conteúdo CSV do Cadastro ERP ({layoutSelecionado.layoutId})
            </label>
            <textarea
              id={csvTextareaId}
              data-testid="textarea-csv-erp-v4"
              rows={4}
              value={csvTexto}
              onChange={(e) => setCsvTexto(e.target.value)}
              className="mono"
              style={{ fontSize: 12 }}
              placeholder="cod_produto;desc_produto;ncm;cst_ibs_cbs;cclasstrib;faturamento_anual"
            />
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <label htmlFor={fileUploadId} className="f">
              Ou carregar arquivo CSV ERP
            </label>
            <input
              id={fileUploadId}
              type="file"
              accept=".csv,.tsv,.txt"
              onChange={(e) => handleUploadCsvArquivo(e.target.files?.[0] || null)}
              style={{ minHeight: '44px' }}
            />

            <button
              type="button"
              data-testid="btn-toggle-quarentena-v4"
              className="st-btn-secondary st-touch-target"
              aria-expanded={quarentenaAberta}
              aria-controls={quarentenaPanelId}
              onClick={() => setQuarentenaAberta((v) => !v)}
              style={{ minHeight: '44px' }}
            >
              {quarentenaAberta ? '▲ Ocultar' : '▼ Ver'} Quarentena ({importacao.linhasQuarentena.length})
            </button>
          </div>
        </div>

        {csvTexto.trim().length > 0 && importacao.statusLayout === 'REMAPEAMENTO_NECESSARIO' && (
          <div
            data-testid="alerta-remapeamento-layout"
            role="alert"
            aria-live="polite"
            className="note critico"
          >
            <div className="t">REMAPEAMENTO_NECESSARIO — Divergência Estrutural de Layout</div>
            <div className="x">
              Colunas obrigatórias ausentes: {importacao.colunasAusentes.join(', ') || 'nenhuma'}. Verifique se o preset selecionado ({layoutSelecionado.layoutId}) corresponde ao cabeçalho do arquivo.
            </div>
          </div>
        )}

        <div
          id={quarentenaPanelId}
          data-testid="tabela-quarentena-v4"
          hidden={!quarentenaAberta}
          style={{ display: quarentenaAberta ? 'block' : 'none' }}
        >
          <div className="st-subcard">
            <strong style={{ fontSize: 13 }}>
              Linhas em Quarentena ({importacao.linhasQuarentena.length})
            </strong>
            {importacao.linhasQuarentena.length === 0 ? (
              <p className="small muted" style={{ margin: '6px 0 0' }}>
                Nenhuma linha rejeitada para quarentena na importação atual.
              </p>
            ) : (
              <div className="scroll" style={{ marginTop: 8 }}>
                <table className="tb" style={{ fontSize: 12 }}>
                  <thead>
                    <tr>
                      <th>Linha</th>
                      <th>Código</th>
                      <th>Motivos</th>
                      <th>Conteúdo Original</th>
                    </tr>
                  </thead>
                  <tbody>
                    {importacao.linhasQuarentena.map((q) => (
                      <tr key={`${q.numeroLinha}-${q.codigoErpDetectado || 'x'}`}>
                        <td className="mono tabular-nums">{q.numeroLinha}</td>
                        <td className="mono">{q.codigoErpDetectado || '—'}</td>
                        <td>{q.motivos.join('; ')}</td>
                        <td className="mono small">{q.linhaOriginal}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 2. KPIS DAS 6 CLASSES DE DIVERGENCIA (ORDENADAS POR RISCO & MATERIALIDADE R$) */}
      <div style={{ marginTop: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
          <strong style={{ fontSize: 13.5 }}>
            Triagem por 6 Classes — Risco P1: <span className="mono tabular-nums">{formatarBrl(auditoria.materialidadeTotalRiscoReais)}</span> · Oportunidade P2: <span className="mono tabular-nums">{formatarBrl(auditoria.materialidadeTotalOportunidadeReais)}</span>
          </strong>
          <button
            type="button"
            data-testid="kpi-classe-TODAS"
            aria-pressed={filtroClasse === 'TODAS'}
            onClick={() => setFiltroClasse('TODAS')}
            className="st-btn-secondary st-touch-target tabular-nums"
            style={{ minHeight: '44px', padding: '6px 12px', fontSize: 12 }}
          >
            Todas ({auditoria.itensOrdenados.length})
          </button>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))',
            gap: 8,
          }}
        >
          {CLASSES_AUDITORIA_ORDEM.map(({ classe, rotulo, sub, corBadge }) => {
            const qtd = auditoria.resumoPorClasse[classe];
            const mat = materialidadePorClasse[classe];
            const ativo = filtroClasse === classe;
            return (
              <button
                key={classe}
                type="button"
                data-testid={`kpi-classe-${classe}`}
                aria-pressed={ativo}
                onClick={() => setFiltroClasse(ativo ? 'TODAS' : classe)}
                className="st-subcard st-touch-target"
                style={{
                  minHeight: '44px',
                  textAlign: 'left',
                  cursor: 'pointer',
                  borderColor: ativo ? 'var(--accent-blue)' : 'var(--border-subtle)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                  <span className={`badge ${corBadge} mono tabular-nums`}>{qtd}</span>
                  <span className="mono tabular-nums" style={{ fontSize: 12, fontWeight: 700 }}>
                    {formatarBrl(mat)}
                  </span>
                </div>
                <strong style={{ fontSize: 12 }}>{rotulo}</strong>
                <span className="small muted">{sub}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 3. TABELA DE ITENS AUDITADOS (ORDEM RISCO + MATERIALIDADE) */}
      {itensVisiveis.length > 0 && (
        <div className="scroll" style={{ marginTop: 14 }}>
          <table className="tb" style={{ fontSize: 12 }}>
            <thead>
              <tr>
                <th>Código ERP</th>
                <th>Descrição / NCM</th>
                <th>Classe v4</th>
                <th className="num">Materialidade</th>
                <th>ERP Informado</th>
                <th>Sugestão Motor v4 (DEP-6)</th>
                <th>Aprovação</th>
              </tr>
            </thead>
            <tbody>
              {itensVisiveis.map((item) => {
                const aprovado = aprovacoesPorChave[item.chaveCanonica]?.statusAprovacao === 'APROVADO';
                const podeDefinirAuto = item.sugestaoMotor.statusDecisao === 'AUTO';
                return (
                  <tr key={item.chaveCanonica} data-testid={`linha-erp-${item.codigoErp}`}>
                    <td className="mono">{item.codigoErp}</td>
                    <td>
                      <div>{item.descricao}</div>
                      <div className="small mono muted tabular-nums">NCM {item.erpInformado.ncm}</div>
                    </td>
                    <td className="mono">{item.classe}</td>
                    <td className="num mono tabular-nums">{formatarBrl(item.materialidadeFinanceiraReais)}</td>
                    <td className="mono small tabular-nums">
                      {item.erpInformado.cstIbsCbs || '—'} / {item.erpInformado.cClassTrib || '—'} (-{item.erpInformado.reducaoErpPct}%)
                    </td>
                    <td className="small">
                      <span className="badge mono">{item.sugestaoMotor.statusDecisao}</span>{' '}
                      <span className="mono tabular-nums">
                        {podeDefinirAuto
                          ? `${item.sugestaoMotor.cst}/${item.sugestaoMotor.cClassTrib} (-${item.sugestaoMotor.reducaoPct}%)`
                          : 'DEP-6 pendente confirmação'}
                      </span>
                    </td>
                    <td>
                      <button
                        type="button"
                        data-testid={`btn-aprovar-item-${item.codigoErp}`}
                        className="mini st-touch-target"
                        onClick={() => handleToggleAprovarItem(item.chaveCanonica, item.codigoErp)}
                        style={{ minHeight: '44px', padding: '6px 10px' }}
                      >
                        {aprovado ? '✓ Aprovado' : 'Aprovar'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* 4. FILA DE PERGUNTAS ADAPTATIVAS POR FAMILIA */}
      <div
        data-testid="fila-perguntas-familia-v4"
        style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 10 }}
      >
        <h4 style={{ margin: 0, fontSize: 14 }}>
          Fila de Perguntas Adaptativas por Família ({auditoria.filaPerguntasAdaptativas.length})
        </h4>

        {auditoria.filaPerguntasAdaptativas.length === 0 ? (
          <p className="small muted" style={{ margin: 0 }}>
            Nenhuma pergunta pendente no lote carregado.
          </p>
        ) : (
          auditoria.filaPerguntasAdaptativas.map((pergunta) => {
            const rasc = rascunhoPerguntas[pergunta.perguntaId] ?? {
              codigoOpcao: pergunta.opcoesPermitidas[0]?.codigo || 'NAO_SEI',
              tipoEvidencia: 'NENHUMA' as const,
              referencia: '',
            };
            const efeitoSelecionado = pergunta.efeitoPorOpcao.find(
              (e) => e.codigoOpcao === rasc.codigoOpcao
            );
            const optSelectId = `${rawId}-perg-opt-${pergunta.perguntaId}`;
            const tipoEvidId = `${rawId}-perg-evtipo-${pergunta.perguntaId}`;
            const refEvidId = `${rawId}-perg-evref-${pergunta.perguntaId}`;

            return (
              <div
                key={pergunta.perguntaId}
                data-testid={`card-pergunta-${pergunta.perguntaId}`}
                className="st-subcard"
                style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <strong>{pergunta.perguntaSugerida}</strong>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <span className="badge blue mono tabular-nums">Score {pergunta.score}</span>
                    <span className="badge grey mono tabular-nums">
                      Alcance: {pergunta.alcance} produto(s)
                    </span>
                    <span className="badge amber mono">{pergunta.evidenciaMinima}</span>
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 8 }}>
                  <div>
                    <label htmlFor={optSelectId} className="f">
                      Resposta da Norma ({pergunta.atributo})
                    </label>
                    <select
                      id={optSelectId}
                      data-testid={`select-opcao-${pergunta.perguntaId}`}
                      value={rasc.codigoOpcao}
                      onChange={(e) =>
                        setRascunhoPerguntas((prev) => ({
                          ...prev,
                          [pergunta.perguntaId]: { ...rasc, codigoOpcao: e.target.value },
                        }))
                      }
                      style={{ minHeight: '44px' }}
                    >
                      {pergunta.opcoesPermitidas.map((opt) => (
                        <option key={opt.codigo} value={opt.codigo}>
                          {opt.rotulo}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor={tipoEvidId} className="f">
                      Comprovação Documental
                    </label>
                    <select
                      id={tipoEvidId}
                      data-testid={`select-evidencia-${pergunta.perguntaId}`}
                      value={rasc.tipoEvidencia}
                      onChange={(e) =>
                        setRascunhoPerguntas((prev) => ({
                          ...prev,
                          [pergunta.perguntaId]: {
                            ...rasc,
                            tipoEvidencia: e.target.value as
                              | 'NENHUMA'
                              | 'DOCUMENTAL'
                              | 'CONSULTA_OFICIAL',
                          },
                        }))
                      }
                      style={{ minHeight: '44px' }}
                    >
                      <option value="NENHUMA">Apenas declarado (sem prova anexada)</option>
                      <option value="DOCUMENTAL">Documento / Ficha / Registro Anexado</option>
                      <option value="CONSULTA_OFICIAL">Consulta Oficial (ANVISA / RFB)</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor={refEvidId} className="f">
                      Referência / Nº Registro / Documento
                    </label>
                    <input
                      id={refEvidId}
                      data-testid={`input-evidencia-${pergunta.perguntaId}`}
                      type="text"
                      value={rasc.referencia}
                      onChange={(e) =>
                        setRascunhoPerguntas((prev) => ({
                          ...prev,
                          [pergunta.perguntaId]: { ...rasc, referencia: e.target.value },
                        }))
                      }
                      placeholder="ex.: REG-ANVISA-12345 ou Laudo Técnico"
                      style={{ minHeight: '44px' }}
                    />
                  </div>
                </div>

                {efeitoSelecionado && (
                  <div className="small" style={{ color: 'var(--ink-2)' }}>
                    <strong>Preview ao vivo:</strong> {efeitoSelecionado.efeitoResumo} (Resultante:{' '}
                    <span className="mono">{efeitoSelecionado.statusResultante}</span>
                    {efeitoSelecionado.cClassTribResultante
                      ? ` · ${efeitoSelecionado.cClassTribResultante}`
                      : ''}
                    )
                  </div>
                )}

                {pergunta.exigeComprovacaoDocumental &&
                  (rasc.tipoEvidencia === 'NENHUMA' || !rasc.referencia.trim()) &&
                  rasc.codigoOpcao !== 'NAO_SEI' && (
                    <div className="small" style={{ color: 'var(--warn)' }}>
                      Atenção: este atributo exige {pergunta.evidenciaMinima}. Sem prova anexada, a resposta fica registrada como <b>DECLARADO</b> e não promove o item para <b>AUTO</b>.
                    </div>
                  )}

                <div>
                  <button
                    type="button"
                    data-testid={`btn-aplicar-pergunta-${pergunta.perguntaId}`}
                    className="st-btn-primary st-touch-target"
                    onClick={() => handleAplicarPerguntaFamilia(pergunta.perguntaId)}
                    style={{ minHeight: '44px', padding: '8px 14px' }}
                  >
                    Aplicar na Família ({pergunta.alcance} item(ns))
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* 5. APROVACAO PROFISSIONAL, DRY-RUN & EXPORTACAO SEGURA */}
      <div
        data-testid="secao-aprovacao-diff-v4"
        className="st-subcard"
        style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 10 }}
      >
        <h4 style={{ margin: 0, fontSize: 14 }}>
          Aprovação Profissional, Dry-Run do Diff &amp; Exportação Segura
        </h4>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
          <div>
            <label htmlFor={respNomeId} className="f">
              Nome do Responsável Técnico
            </label>
            <input
              id={respNomeId}
              data-testid="input-responsavel-nome"
              type="text"
              value={responsavelNome}
              onChange={(e) => setResponsavelNome(e.target.value)}
              placeholder="ex.: Maria Portela"
              style={{ minHeight: '44px' }}
            />
          </div>
          <div>
            <label htmlFor={respCrcId} className="f">
              CRC do Responsável
            </label>
            <input
              id={respCrcId}
              data-testid="input-responsavel-crc"
              type="text"
              value={responsavelCrc}
              onChange={(e) => setResponsavelCrc(e.target.value)}
              placeholder="ex.: PR-012345/O"
              style={{ minHeight: '44px' }}
            />
          </div>
          <div>
            <label htmlFor={justId} className="f">
              Justificativa Técnica
            </label>
            <input
              id={justId}
              data-testid="input-aprovacao-justificativa"
              type="text"
              value={justificativaPadrao}
              onChange={(e) => setJustificativaPadrao(e.target.value)}
              style={{ minHeight: '44px' }}
            />
          </div>
          <div>
            <label htmlFor={evidId} className="f">
              Evidência (opcional para itens não AUTO)
            </label>
            <input
              id={evidId}
              data-testid="input-aprovacao-evidencia"
              type="text"
              value={evidenciaPadrao}
              onChange={(e) => setEvidenciaPadrao(e.target.value)}
              placeholder="Referência documental"
              style={{ minHeight: '44px' }}
            />
          </div>
        </div>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <button
            type="button"
            data-testid="btn-aprovar-elegiveis-v4"
            className="st-btn-primary st-touch-target"
            onClick={handleAprovarElegiveisEmLote}
            style={{ minHeight: '44px', padding: '8px 14px' }}
          >
            ✓ Aprovar Itens Elegíveis com Evidência
          </button>

          <button
            type="button"
            data-testid="btn-exportar-diff-csv-v4"
            className="st-btn-secondary st-touch-target"
            onClick={handleExportarCsvSeguro}
            style={{ minHeight: '44px', padding: '8px 14px' }}
          >
            Exportar Diff Carga ERP (CSV Seguro)
          </button>

          <button
            type="button"
            data-testid="btn-exportar-devolutivo-html-v4"
            className="st-btn-secondary st-touch-target"
            onClick={handleExportarDevolutivoHtml}
            style={{ minHeight: '44px', padding: '8px 14px' }}
          >
            Exportar Relatório Devolutivo (HTML)
          </button>

          <button
            type="button"
            data-testid="btn-exportar-devolutivo-md-v4"
            className="st-btn-secondary st-touch-target"
            onClick={handleExportarDevolutivoMarkdown}
            style={{ minHeight: '44px', padding: '8px 14px' }}
          >
            Exportar Relatório Devolutivo (Markdown)
          </button>
        </div>

        <div data-testid="dryrun-diff-aprovado-v4" className="note info" style={{ marginTop: 4 }}>
          <div className="t tabular-nums">
            Prévia Dry-Run: {diffAprovado.dryRun.totalIncluidos} incluído(s) ·{' '}
            {diffAprovado.dryRun.totalExcluidos} excluído(s) por pendência · Materialidade Aprovada:{' '}
            {formatarBrl(diffAprovado.dryRun.materialidadeAprovadaReais)}
          </div>
          <div className="x small mono">
            Hash do pacote: {diffAprovado.pacoteHashSha256.slice(0, 16)}
            {diffAprovado.excluidosPorPendencia.length > 0 && (
              <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                {diffAprovado.excluidosPorPendencia.map((ex) => (
                  <li key={ex.chaveCanonica}>
                    Excluído: {ex.codigoErp} — {ex.motivoExclusao}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {(ultimoCsvExportado || ultimoHtmlExportado || ultimoMarkdownExportado) && (
          <div data-testid="previews-exportacao-v4" className="small muted mono">
            {ultimoCsvExportado ? `CSV pronto (${ultimoCsvExportado.length} chars) ` : ''}
            {ultimoHtmlExportado ? `HTML pronto (${ultimoHtmlExportado.length} chars) ` : ''}
            {ultimoMarkdownExportado ? `MD pronto (${ultimoMarkdownExportado.length} chars)` : ''}
          </div>
        )}
      </div>

      {/* 6. CONFERENCIA DE REIMPORTACAO */}
      <div
        data-testid="secao-reimportacao-v4"
        className="st-subcard"
        style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 8 }}
      >
        <h4 style={{ margin: 0, fontSize: 14 }}>
          Conferência de Reimportação Pós-Carga ERP
        </h4>
        <label htmlFor={reimpTextareaId} className="f">
          Cole a nova exportação do ERP para conferir 100% contra o Diff Aprovado
        </label>
        <textarea
          id={reimpTextareaId}
          data-testid="textarea-reimportacao-v4"
          rows={3}
          value={csvReimportacao}
          onChange={(e) => setCsvReimportacao(e.target.value)}
          className="mono"
          style={{ fontSize: 12 }}
          placeholder="Cole aqui o CSV reexportado pelo ERP após aplicar o retorno aprovado"
        />
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <button
            type="button"
            data-testid="btn-conferir-reimportacao-v4"
            className="st-btn-secondary st-touch-target"
            onClick={handleConferirReimportacao}
            style={{ minHeight: '44px', padding: '8px 14px' }}
          >
            Conferir Reimportação
          </button>

          {resultadoReimportacao && (
            <span
              data-testid="badge-reimportacao-status"
              className={`badge mono tabular-nums ${
                resultadoReimportacao.conforme100Porcento ? 'green' : 'red'
              }`}
            >
              {resultadoReimportacao.conforme100Porcento
                ? `100% CONFERIDO (${resultadoReimportacao.totalConferidoComSucesso}/${resultadoReimportacao.totalEsperado})`
                : `DIVERGENTE (${resultadoReimportacao.taxaConformidadePct}% · ${resultadoReimportacao.divergenciasRemanescentes.length} divergência(s))`}
            </span>
          )}
        </div>
      </div>

      {feedbackStatus && (
        <div role="status" aria-live="polite" className="small" style={{ marginTop: 10, color: 'var(--ok)' }}>
          {feedbackStatus}
        </div>
      )}
    </section>
  );
}
