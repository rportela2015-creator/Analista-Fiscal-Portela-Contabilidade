import { randomUUID } from 'node:crypto';
import {
  ErroRegraNegocioEstoqueCbs,
  obterLoteEstoqueCbs,
  salvarResultadoApuracao,
} from '@/lib/db/estoque-cbs-repository';
import {
  executarMotorEstoqueCbs,
  type EntradaMotorEstoqueCbs,
} from '@/lib/fiscal/estoque-cbs-motor-bridge';
import {
  consultarBaseRfbEstoqueCbs,
  enriquecerNcmsRegulatorioEstoqueCbs,
  projetarAbsorcao12xESimularVirada,
} from '@/lib/integracoes/estoque-cbs-rtc';
import type {
  AgrupamentoF150Input,
  MemoriaCalculoInput,
  MovimentacaoCreditoInput,
} from '@/lib/types/credito-estoque';

function normDateStr(val: unknown): string | null {
  if (val === null || val === undefined || val === '') return null;
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  const s = String(val).trim();
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : s;
}

function normTsStr(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  return String(val ?? '');
}

export interface OpcoesExecucaoApuracaoEstoqueCbs {
  faturamentoMensalEstimado2027?: string | number | null;
  aliqCbsEstimadaPct?: string | number | null;
  usuarioResponsavel?: string;
}

export async function executarApuracaoCompletaLoteEstoqueCbs(
  loteId: string,
  opcoes: OpcoesExecucaoApuracaoEstoqueCbs = {}
) {
  const completo = await obterLoteEstoqueCbs(loteId);
  if (!completo) return null;

  if (completo.lote.status_lote === 'APROVADO' || completo.lote.status_lote === 'TRANSMITIDO') {
    throw new ErroRegraNegocioEstoqueCbs(
      'LOTE_JA_APROVADO_OU_TRANSMITIDO',
      409,
      `Lote em status ${completo.lote.status_lote} não pode ser reapaurado destrutivamente sobre histórico existente.`
    );
  }

  const expectedUpdatedAt = completo.lote.updated_at ? normTsStr(completo.lote.updated_at) : null;

  const payloadMotor: EntradaMotorEstoqueCbs = {
    lote: {
      id: completo.lote.id,
      empresa_id: completo.lote.empresa_id,
      cnpj_matriz: completo.lote.cnpj_matriz,
      pa_competencia: completo.lote.pa_competencia,
      tipo_escrit: completo.lote.tipo_escrit,
      num_rec_anterior: completo.lote.num_rec_anterior,
      regime_cbs_2027: completo.lote.regime_cbs_2027,
      regime_irpj_2026: completo.lote.regime_irpj_2026,
      cod_inc_trib_2026: completo.lote.cod_inc_trib_2026 as 1 | 2 | 3,
      metodo_custeio: completo.lote.metodo_custeio,
      possui_custos_integrados: completo.lote.possui_custos_integrados,
      dt_inventario:
        completo.lote.dt_inventario === '2027-02-28' ? '2027-02-28' : '2026-12-31',
      dt_transmissao_prevista: normDateStr(completo.lote.dt_transmissao_prevista),
      ja_transmitiu_f150: completo.lote.ja_transmitiu_f150,
      status_lote: 'APURADO',
      versao_normas: completo.lote.versao_normas,
      rfb_sqlite_sha256: completo.lote.rfb_sqlite_sha256,
    },
    estabelecimentos: completo.estabelecimentos as unknown as EntradaMotorEstoqueCbs['estabelecimentos'],
    itens: completo.itens as unknown as EntradaMotorEstoqueCbs['itens'],
    parcelas: completo.parcelas.map((p) => ({
      ...(p as Record<string, unknown>),
      dt_emissao: normDateStr(p.dt_emissao),
      dt_entrada: normDateStr(p.dt_entrada),
    })) as unknown as EntradaMotorEstoqueCbs['parcelas'],
    detalhes_importacao: completo.detalhesImportacao.map((d) => ({
      ...(d as Record<string, unknown>),
      data_importacao: normDateStr(d.data_importacao) ?? '2026-06-15',
    })) as unknown as EntradaMotorEstoqueCbs['detalhes_importacao'],
    composicoes: completo.composicoes as unknown as EntradaMotorEstoqueCbs['composicoes'],
    processos: completo.processos.map((pr) => ({
      ...(pr as Record<string, unknown>),
      dt_transito_em_julgado: normDateStr(pr.dt_transito_em_julgado),
      dt_sent_adm: normDateStr(pr.dt_sent_adm),
    })) as unknown as EntradaMotorEstoqueCbs['processos'],
    eventos: completo.eventos.map((ev) => ({
      ...(ev as Record<string, unknown>),
      dt_emissao_origem: normDateStr(ev.dt_emissao_origem),
      dt_hora_evento: normTsStr(ev.dt_hora_evento),
    })) as unknown as EntradaMotorEstoqueCbs['eventos'],
  };

  const resultadoMotor = await executarMotorEstoqueCbs(payloadMotor);
  const baseRfb = await consultarBaseRfbEstoqueCbs();

  const ncmsUnicos = completo.itens
    .map((it) => String(it.ncm ?? '').replace(/\D/g, ''))
    .filter((n) => n.length === 8);

  const [enriquecimentoNcms, projecao12x] = await Promise.all([
    enriquecerNcmsRegulatorioEstoqueCbs(ncmsUnicos),
    projetarAbsorcao12xESimularVirada({
      cronograma12x: resultadoMotor.cronograma_12x,
      faturamentoMensalEstimado2027: opcoes.faturamentoMensalEstimado2027,
      aliqCbsEstimadaPct: opcoes.aliqCbsEstimadaPct,
      regimeIrpj2026: completo.lote.regime_irpj_2026,
      regimeCbs2027: completo.lote.regime_cbs_2027,
      creditoEstoqueApuradoTotal: resultadoMotor.resumo.credito_escriturado_total,
      uf: String(completo.estabelecimentos[0]?.uf ?? 'PR'),
    }),
  ]);

  const agrupamentosParaDb: Array<AgrupamentoF150Input & { id: string }> =
    resultadoMotor.agrupamentos_f150.map((g) => ({
      id: randomUUID(),
      estabelecimento_id:
        g.estabelecimento_id || String(completo.estabelecimentos[0]?.id ?? ''),
      chave_agrupamento: g.chave_agrupamento,
      nat_bc_cred: g.nat_bc_cred,
      desc_est: g.desc_est,
      modalidade_aliquota: g.modalidade_aliquota,
      unidade_medida_grupo: g.unidade_medida_grupo,
      cod_cta: g.cod_cta,
      cst_pis: g.cst_pis,
      aliq_pis: g.aliq_pis,
      cst_cofins: g.cst_cofins,
      aliq_cofins: g.aliq_cofins,
      vl_tot_est: g.vl_tot_est,
      est_imp: g.est_imp,
      vl_bc_est: g.vl_bc_est,
      vl_bc_men_est: g.vl_bc_men_est,
      vl_cred_pis: g.vl_cred_pis,
      vl_cred_cofins: g.vl_cred_cofins,
      credito_legal_apurado: g.credito_legal_apurado,
      credito_escriturado: g.credito_escriturado,
      diferenca_arredondamento: g.diferenca_arredondamento,
      processos_f159_json: g.processos_f159,
    }));

  const memoriasParaDb: MemoriaCalculoInput[] = resultadoMotor.memorias.map((m) => ({
    parcela_id: m.parcela_id,
    agrupamento_f150_id: null,
    unidade: m.unidade,
    v_tot: m.v_tot,
    est_imp: m.est_imp,
    v_elegivel: m.v_elegivel,
    pis_mensal: m.pis_mensal,
    cofins_mensal: m.cofins_mensal,
    cbs_total_legal: m.cbs_total_legal,
    cbs_contingente_judicial: m.cbs_contingente_judicial ?? '0',
    status_elegibilidade: m.status_elegibilidade,
    motivo_detalhado: m.motivo_detalhado,
    regra_id: m.regra_id,
    content_hash_sha256: m.content_hash_sha256,
  }));

  const movimentacoesParaDb: MovimentacaoCreditoInput[] = [
    {
      estado_credito: 'APURADO',
      competencia: completo.lote.pa_competencia,
      valor: resultadoMotor.resumo.credito_escriturado_total,
      observacao: `Apuração v${resultadoMotor.versao_motor} (${baseRfb.origemRtc})`,
    },
  ];

  const persistencia = await salvarResultadoApuracao(
    loteId,
    {
      status_lote: 'APURADO',
      versao_normas: resultadoMotor.versao_normas,
      rfb_sqlite_sha256: baseRfb.rfbSqliteSha256,
      credito_legal_total: resultadoMotor.resumo.credito_legal_total,
      credito_escriturado_total: resultadoMotor.resumo.credito_escriturado_total,
      diferenca_arredondamento: resultadoMotor.resumo.diferenca_arredondamento,
      credito_contingente_judicial: resultadoMotor.resumo.credito_contingente_judicial,
    },
    agrupamentosParaDb,
    memoriasParaDb,
    projecao12x.cronogramaProjetado,
    movimentacoesParaDb,
    opcoes.usuarioResponsavel || 'APURACAO_API_E4',
    expectedUpdatedAt
  );

  return {
    loteId,
    ...resultadoMotor,
    baseRfb,
    enriquecimentoNcms,
    projecao12x,
    persistencia,
  };
}
