/**
 * Bridge TypeScript (camada fiscal, zero imports `node:*` — DEP-1)
 * para execução determinística do Motor Matemático Python Decimal v2.0
 * de Crédito Presumido de CBS sobre Estoque de Abertura.
 */

import {
  CriarLoteEstoqueSchema,
  type CriarLoteEstoqueInput,
  type EstabelecimentoEstoqueInput,
  type EventoEstoqueInput,
  type ImportacaoDetalheInput,
  type InventarioItemInput,
  type ParcelaEstoqueInput,
  type ProcessoReferenciadoInput,
  type ComposicaoIndustrialInput,
} from '../types/credito-estoque';
import {
  invocarWorkerEstoqueCbsPython,
  MotorEstoqueCbsBridgeError,
  resolverExecutavelPythonEstoque,
} from '../integracoes/estoque-cbs-python-runner';

export { MotorEstoqueCbsBridgeError, resolverExecutavelPythonEstoque };

export interface EntradaMotorEstoqueCbs {
  lote: CriarLoteEstoqueInput;
  estabelecimentos?: EstabelecimentoEstoqueInput[];
  itens: InventarioItemInput[];
  parcelas: (ParcelaEstoqueInput & {
    importacao_detalhe?: Omit<ImportacaoDetalheInput, 'parcela_id'> | ImportacaoDetalheInput;
  })[];
  detalhes_importacao?: ImportacaoDetalheInput[];
  composicoes?: ComposicaoIndustrialInput[];
  processos?: ProcessoReferenciadoInput[];
  eventos?: (EventoEstoqueInput & { parcelas_apropriadas?: number })[];
}

export interface ResultadoResumoMotorEstoqueCbs {
  credito_legal_total: string;
  credito_escriturado_total: string;
  diferenca_arredondamento: string;
  credito_potencial_pendente: string;
  credito_contingente_judicial: string;
}

export interface ResultadoEspelho1980 {
  vl_pis: string;
  vl_cofins: string;
  vl_cred_cbs: string;
  vl_cred_cbs_estoque: string;
}

export interface ResultadoAgrupamentoF150 {
  estabelecimento_id: string;
  cnpj_estabelecimento: string;
  chave_agrupamento: string;
  nat_bc_cred: string;
  desc_est: string;
  origem_aquisicao: string;
  modalidade_aliquota: 'AD_VALOREM' | 'AD_REM';
  unidade_medida_grupo: string;
  cod_cta: string | null;
  cst_pis: string;
  aliq_pis: string;
  cst_cofins: string;
  aliq_cofins: string;
  vl_tot_est: string;
  est_imp: string;
  vl_bc_est: string;
  vl_bc_men_est: string;
  vl_cred_pis: string;
  vl_cred_cofins: string;
  credito_legal_apurado: string;
  credito_escriturado: string;
  diferenca_arredondamento: string;
  processos_f159: Array<{
    num_proc: string;
    ind_proc: string;
    transito_em_julgado: boolean;
  }>;
}

export interface ResultadoMemoriaParcela {
  parcela_id: string;
  sku: string;
  cnpj_estabelecimento: string;
  unidade: string;
  v_tot: string;
  est_imp: string;
  v_elegivel: string;
  pis_mensal: string;
  cofins_mensal: string;
  cbs_total_legal: string;
  cbs_contingente_judicial?: string;
  status_elegibilidade: 'ELEGIVEL' | 'ELEGIVEL_PARCIAL' | 'INELEGIVEL' | 'PENDENTE_ANALISE';
  motivo_detalhado: string;
  regra_id: string | null;
  alerta_processo_sem_transito: boolean;
  detalhamento_componentes: Array<Record<string, unknown>>;
  content_hash_sha256: string;
}

export interface ResultadoCronograma12x {
  numero_parcela: number;
  competencia: string;
  valor_parcela: string;
  status_parcela: string;
}

export interface ResultadoPropostaEstorno {
  evento_id: string;
  parcela_id: string;
  sku: string;
  valor_fiscal_evento: string;
  parcelas_apropriadas: number;
  credito_devolvido_total: string;
  valor_estorno_apuracao_assistida: string;
  valor_reducao_parcelas_futuras: string;
  impacta_f150: boolean;
}

export interface ResultadoResumoProduto {
  cnpj_estabelecimento: string;
  cod_deposito: string;
  inventario_item_id: string;
  sku: string;
  descricao_item: string;
  ncm: string;
  tipo_item_sped: string;
  unidade_medida: string;
  quantidade: string;
  custo_unitario_irpj: string;
  custo_total_irpj: string;
  modalidade_aliquota: 'AD_VALOREM' | 'AD_REM';
  unidade_calculo: string;
  v_tot: string;
  est_imp: string;
  v_elegivel: string;
  aliquota_ou_regra: string;
  cbs_total_legal: string;
  cbs_mensal_1_12: string;
  credito_potencial_pendente: string;
  cbs_contingente_judicial: string;
  qtd_parcelas: number;
  possui_override: boolean;
  status_consolidado: 'ELEGIVEL' | 'ELEGIVEL_PARCIAL' | 'INELEGIVEL' | 'PENDENTE_ANALISE';
  motivos: string[];
}

export interface ResultadoMotorEstoqueCbs {
  ok: true;
  versao_motor: string;
  versao_normas: string;
  resumo: ResultadoResumoMotorEstoqueCbs;
  totais_por_unidade: Record<string, Record<string, string>>;
  espelho_1980: ResultadoEspelho1980;
  agrupamentos_f150: ResultadoAgrupamentoF150[];
  memorias: ResultadoMemoriaParcela[];
  resumo_por_produto?: ResultadoResumoProduto[];
  cronograma_12x: ResultadoCronograma12x[];
  propostas_estorno_pos_transmissao: ResultadoPropostaEstorno[];
  alertas: Array<{
    codigo: string;
    parcela_id?: string;
    sku?: string;
    num_proc?: string;
    mensagem: string;
  }>;
  content_hash_sha256: string;
}

export async function executarMotorEstoqueCbs(
  payload: EntradaMotorEstoqueCbs,
  opcoes?: {
    rootDir?: string;
    timeoutMs?: number;
  }
): Promise<ResultadoMotorEstoqueCbs> {
  const loteValidado = CriarLoteEstoqueSchema.parse(payload.lote);
  const payloadNormalizado = {
    ...payload,
    lote: loteValidado,
  };

  const stdoutText = await invocarWorkerEstoqueCbsPython(
    JSON.stringify(payloadNormalizado),
    {
      rootDir: opcoes?.rootDir,
      timeoutMs: opcoes?.timeoutMs,
      action: 'calcular',
    }
  );

  const parsed = JSON.parse(stdoutText) as ResultadoMotorEstoqueCbs & {
    ok?: boolean;
    codigo?: string;
    mensagem?: string;
  };

  if (!parsed || parsed.ok !== true || !parsed.content_hash_sha256) {
    throw new MotorEstoqueCbsBridgeError(
      parsed?.codigo || 'RESPOSTA_INVALIDA_WORKER',
      parsed?.mensagem || 'Resposta do motor Python não contém estrutura válida.'
    );
  }

  return parsed;
}
