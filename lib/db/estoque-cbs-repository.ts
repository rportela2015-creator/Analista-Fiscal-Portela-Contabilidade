/**
 * Repositório PostgreSQL para Crédito Presumido de CBS sobre Estoque de Abertura (v2.0)
 * Todas as operações de escrita utilizam transações explícitas (BEGIN/COMMIT/ROLLBACK)
 * e queries 100% parametrizadas sobre getDbPool() de lib/db/client.ts.
 */

import { createHash, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { DecimalHalfUp } from '../math/decimal-fiscal';
import { getDbPool } from './client';
import { getNormasEstoqueCbs } from '../fiscal/estoque-cbs-normas';
import { validarChaveNfeModulo11 } from '../fiscal/mapeador-colunas-erp';
import {
  AtualizarCabecalhoLoteSchema,
  ComposicaoIndustrialInputSchema,
  ConciliarSpedOpcoesSchema,
  CriarLoteEstoqueSchema,
  EstabelecimentoEstoqueInputSchema,
  EventoEstoqueInputSchema,
  ImportacaoDetalheInputSchema,
  InventarioItemInputSchema,
  ParcelaEstoqueInputSchema,
  ProcessoReferenciadoInputSchema,
  SaneamentoFinoParcelaSchema,
  SaneamentoLoteParcelasSchema,
  TemplateErpInputSchema,
  type AgrupamentoF150Input,
  type AtualizarCabecalhoLoteInput,
  type ComposicaoIndustrialInput,
  type ConciliarSpedOpcoes,
  type CriarLoteEstoqueInput,
  type Cronograma12xInput,
  type EstabelecimentoEstoqueInput,
  type EventoEstoqueInput,
  type ImportacaoDetalheInput,
  type InventarioItemInput,
  type LoteEstoqueCbsCompleto,
  type LoteEstoqueCbsRecord,
  type MemoriaCalculoInput,
  type MovimentacaoCreditoInput,
  type ParcelaEstoqueInput,
  type ProcessoReferenciadoInput,
  type ResultadoConciliacaoSpedLote,
  type ResumoApuracaoLoteInput,
  type SaneamentoFinoParcelaInput,
  type SaneamentoLoteParcelasInput,
  type TemplateErpInput,
  type TemplateErpRecord,
} from '../types/credito-estoque';

function exigirPool() {
  const pool = getDbPool();
  if (!pool) {
    throw new Error('DATABASE_URL não configurada: repositório PostgreSQL de Estoque CBS indisponível.');
  }
  return pool;
}

async function comTransacao<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const pool = exigirPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const resultado = await fn(client);
    await client.query('COMMIT');
    return resultado;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

function ordenarParaHash(valor: unknown): unknown {
  if (Array.isArray(valor)) {
    return valor.map(ordenarParaHash);
  }
  if (valor && typeof valor === 'object') {
    const ordenado: Record<string, unknown> = {};
    for (const chave of Object.keys(valor as Record<string, unknown>).sort()) {
      ordenado[chave] = ordenarParaHash((valor as Record<string, unknown>)[chave]);
    }
    return ordenado;
  }
  return valor;
}

function sha256Canonico(dados: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(ordenarParaHash(dados)))
    .digest('hex');
}

function formatarDataIsoCampo(val: unknown): string {
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  const str = String(val ?? '');
  return /^\d{4}-\d{2}-\d{2}/.test(str) ? str.slice(0, 10) : str;
}

function formatarTimestampCampo(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  return String(val ?? '');
}

function mapRowToLote(
  row: Record<string, unknown>,
  dataBaseOverride?: string | null
): LoteEstoqueCbsRecord {
  const dtCol = formatarDataIsoCampo(row.dt_inventario);
  const dtEfetiva: '2027-02-28' | '2026-12-31' =
    dataBaseOverride === '2027-02-28' || dataBaseOverride === '2026-12-31'
      ? dataBaseOverride
      : dtCol === '2027-02-28'
        ? '2027-02-28'
        : '2026-12-31';

  return {
    id: String(row.id),
    empresa_id: String(row.empresa_id),
    cnpj_matriz: String(row.cnpj_matriz),
    pa_competencia: String(row.pa_competencia),
    tipo_escrit: (String(row.tipo_escrit || '0') === '1' ? '1' : '0'),
    num_rec_anterior: row.num_rec_anterior != null ? String(row.num_rec_anterior) : null,
    regime_cbs_2027: String(row.regime_cbs_2027),
    regime_irpj_2026: String(row.regime_irpj_2026),
    cod_inc_trib_2026: Number(row.cod_inc_trib_2026),
    metodo_custeio: String(row.metodo_custeio) === 'PEPS' ? 'PEPS' : 'CUSTO_MEDIO',
    possui_custos_integrados: Boolean(row.possui_custos_integrados),
    dt_inventario: dtEfetiva,
    data_base_inventario: dtEfetiva,
    dt_transmissao_prevista:
      row.dt_transmissao_prevista != null ? formatarDataIsoCampo(row.dt_transmissao_prevista) : null,
    dt_transmissao_efetiva:
      row.dt_transmissao_efetiva != null ? formatarTimestampCampo(row.dt_transmissao_efetiva) : null,
    ja_transmitiu_f150: Boolean(row.ja_transmitiu_f150),
    status_lote: String(row.status_lote),
    versao_normas: row.versao_normas != null ? String(row.versao_normas) : null,
    rfb_sqlite_sha256: row.rfb_sqlite_sha256 != null ? String(row.rfb_sqlite_sha256) : null,
    content_hash_sha256: row.content_hash_sha256 != null ? String(row.content_hash_sha256) : null,
    credito_legal_total: row.credito_legal_total != null ? String(row.credito_legal_total) : null,
    credito_escriturado_total:
      row.credito_escriturado_total != null ? String(row.credito_escriturado_total) : null,
    diferenca_arredondamento:
      row.diferenca_arredondamento != null ? String(row.diferenca_arredondamento) : null,
    credito_contingente_judicial:
      row.credito_contingente_judicial != null ? String(row.credito_contingente_judicial) : null,
    aprovado_por: row.aprovado_por != null ? String(row.aprovado_por) : null,
    aprovado_em: row.aprovado_em != null ? formatarTimestampCampo(row.aprovado_em) : null,
    created_at: formatarTimestampCampo(row.created_at),
    updated_at: formatarTimestampCampo(row.updated_at),
  };
}

function extrairDataBaseDeLogs(logs: Array<Record<string, unknown>>): string | null {
  for (const logRow of logs) {
    const acao = String(logRow.acao ?? '');
    if (acao !== 'CABECALHO_LOTE_ATUALIZADO' && acao !== 'LOTE_CRIADO') continue;
    const rawDet = logRow.detalhes_json;
    if (!rawDet) continue;
    let det: Record<string, unknown> | null = null;
    if (typeof rawDet === 'string') {
      try {
        const parsedDet: unknown = JSON.parse(rawDet);
        if (parsedDet && typeof parsedDet === 'object') {
          det = parsedDet as Record<string, unknown>;
        }
      } catch {
        continue;
      }
    } else if (typeof rawDet === 'object') {
      det = rawDet as Record<string, unknown>;
    }
    if (!det) continue;
    const depois =
      det.depois && typeof det.depois === 'object'
        ? (det.depois as Record<string, unknown>)
        : null;
    const candidato = String(depois?.data_base_inventario ?? det.data_base_inventario ?? '').trim();
    if (candidato === '2027-02-28' || candidato === '2026-12-31') {
      return candidato;
    }
  }
  return null;
}

function mapRowToTemplate(row: Record<string, unknown>): TemplateErpRecord {
  return {
    id: String(row.id),
    empresa_id: row.empresa_id != null ? String(row.empresa_id) : null,
    nome_template: String(row.nome_template),
    erp_origem: row.erp_origem != null ? String(row.erp_origem) : null,
    headers_sha256: String(row.headers_sha256),
    mapeamento_json:
      row.mapeamento_json && typeof row.mapeamento_json === 'object'
        ? (row.mapeamento_json as Record<string, unknown>)
        : {},
    created_at: formatarTimestampCampo(row.created_at),
    updated_at: formatarTimestampCampo(row.updated_at),
  };
}

// ============================================================================
// 1. SINCRONIZAÇÃO DE REGRAS NORMATIVAS
// ============================================================================

export async function sincronizarRegrasFiscaisEstoqueCbs(
  responsavel: string = 'SISTEMA_CARGA_NORMATIVA'
): Promise<{ versao: string; sincronizadas: number }> {
  const catalogo = getNormasEstoqueCbs();
  return comTransacao(async (client) => {
    let count = 0;
    for (const regra of catalogo.regras_fiscais) {
      const hashDoc = sha256Canonico(regra);
      const dataValidacao = regra.status_validacao === 'VALIDADA' ? new Date().toISOString() : null;
      await client.query(
        `INSERT INTO estoque_cbs_regra_fiscal (
          regra_id, versao, categoria, fundamento_legal, descricao,
          tipo_calculo, percentual, vigencia_inicio, vigencia_fim,
          status_validacao, fonte_oficial, hash_documento,
          responsavel_validacao, data_validacao, updated_at
        ) VALUES (
          $1, $2, $3, $4, $5,
          $6, $7, $8, $9,
          $10, $11, $12,
          $13, $14, now()
        )
        ON CONFLICT (regra_id, versao) DO UPDATE SET
          categoria = EXCLUDED.categoria,
          fundamento_legal = EXCLUDED.fundamento_legal,
          descricao = EXCLUDED.descricao,
          tipo_calculo = EXCLUDED.tipo_calculo,
          percentual = EXCLUDED.percentual,
          vigencia_inicio = EXCLUDED.vigencia_inicio,
          vigencia_fim = EXCLUDED.vigencia_fim,
          status_validacao = EXCLUDED.status_validacao,
          fonte_oficial = EXCLUDED.fonte_oficial,
          hash_documento = EXCLUDED.hash_documento,
          responsavel_validacao = COALESCE(EXCLUDED.responsavel_validacao, estoque_cbs_regra_fiscal.responsavel_validacao),
          data_validacao = COALESCE(EXCLUDED.data_validacao, estoque_cbs_regra_fiscal.data_validacao),
          updated_at = now()`,
        [
          regra.regra_id,
          regra.versao,
          regra.categoria,
          regra.fundamento_legal,
          regra.descricao,
          regra.tipo_calculo,
          regra.percentual !== null && regra.percentual !== undefined ? String(regra.percentual) : null,
          regra.vigencia_inicio,
          regra.vigencia_fim,
          regra.status_validacao,
          regra.fonte_oficial,
          hashDoc,
          regra.status_validacao === 'VALIDADA' ? responsavel : null,
          dataValidacao,
        ]
      );
      count++;
    }
    return { versao: catalogo.versao, sincronizadas: count };
  });
}

// ============================================================================
// 2. CRUD DE LOTES DE ESTOQUE CBS
// ============================================================================

export async function criarLoteEstoqueCbs(
  input: CriarLoteEstoqueInput,
  usuarioResponsavel: string = 'SISTEMA'
): Promise<LoteEstoqueCbsRecord> {
  const parsed = CriarLoteEstoqueSchema.parse(input);
  const id = parsed.id ?? randomUUID();

  return comTransacao(async (client) => {
    const res = await client.query(
      `INSERT INTO estoque_cbs_lote (
        id, empresa_id, cnpj_matriz, pa_competencia, tipo_escrit,
        num_rec_anterior, regime_cbs_2027, regime_irpj_2026,
        cod_inc_trib_2026, metodo_custeio, possui_custos_integrados,
        dt_inventario, dt_transmissao_prevista, ja_transmitiu_f150,
        status_lote, versao_normas, rfb_sqlite_sha256
      ) VALUES (
        $1, $2, $3, $4, $5,
        $6, $7, $8,
        $9, $10, $11,
        $12, $13, $14,
        $15, $16, $17
      )
      RETURNING *`,
      [
        id,
        parsed.empresa_id,
        parsed.cnpj_matriz,
        parsed.pa_competencia,
        parsed.tipo_escrit,
        parsed.num_rec_anterior ?? null,
        parsed.regime_cbs_2027,
        parsed.regime_irpj_2026,
        parsed.cod_inc_trib_2026,
        parsed.metodo_custeio,
        parsed.possui_custos_integrados,
        // Migration 0004 (imutável) possui CHECK (dt_inventario = DATE '2026-12-31');
        // a data-base efetiva ('2027-02-28' ou '2026-12-31') é auditada no log e hidratada na leitura.
        '2026-12-31',
        parsed.dt_transmissao_prevista ?? null,
        parsed.ja_transmitiu_f150,
        parsed.status_lote,
        parsed.versao_normas ?? null,
        parsed.rfb_sqlite_sha256 ?? null,
      ]
    );

    const lote = mapRowToLote(res.rows[0], parsed.dt_inventario);
    const hashAuditoria = sha256Canonico(lote);

    await client.query(
      `INSERT INTO estoque_cbs_auditoria_log (
        id, lote_id, acao, usuario_responsavel, detalhes_json, content_hash_sha256
      ) VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
      [
        randomUUID(),
        lote.id,
        'LOTE_CRIADO',
        usuarioResponsavel,
        JSON.stringify({
          cnpj_matriz: lote.cnpj_matriz,
          pa_competencia: lote.pa_competencia,
          metodo_custeio: lote.metodo_custeio,
          dt_inventario: parsed.dt_inventario,
          data_base_inventario: parsed.dt_inventario,
        }),
        hashAuditoria,
      ]
    );

    return lote;
  });
}

async function comLeituraConsistente<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const pool = exigirPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const resultado = await fn(client);
    await client.query('COMMIT');
    return resultado;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function obterLoteEstoqueCbs(loteId: string): Promise<LoteEstoqueCbsCompleto | null> {
  return comLeituraConsistente(async (client) => {
    const resLote = await client.query('SELECT * FROM estoque_cbs_lote WHERE id = $1', [loteId]);
    if (resLote.rows.length === 0) return null;

    const lote = mapRowToLote(resLote.rows[0]);

    const resEstab = await client.query(
      'SELECT * FROM estoque_cbs_estabelecimento WHERE lote_id = $1 ORDER BY is_matriz DESC, cnpj_estabelecimento ASC',
      [loteId]
    );
    const resItens = await client.query(
      'SELECT * FROM estoque_cbs_inventario_item WHERE lote_id = $1 ORDER BY id_item_sku ASC',
      [loteId]
    );
    const resParcelas = await client.query(
      'SELECT * FROM estoque_cbs_parcela WHERE lote_id = $1 ORDER BY inventario_item_id ASC, id ASC',
      [loteId]
    );
    const resImp = await client.query(
      `SELECT d.*
       FROM estoque_cbs_importacao_detalhe d
       INNER JOIN estoque_cbs_parcela p ON p.id = d.parcela_id
       WHERE p.lote_id = $1
       ORDER BY d.data_importacao ASC, d.numero_di_duimp ASC`,
      [loteId]
    );
    const resComp = await client.query(
      'SELECT * FROM estoque_cbs_composicao_industrial WHERE lote_id = $1 ORDER BY inventario_item_id ASC, tipo_componente ASC',
      [loteId]
    );
    const resProc = await client.query(
      'SELECT * FROM estoque_cbs_processo_referenciado WHERE lote_id = $1 ORDER BY ind_proc ASC, num_proc ASC',
      [loteId]
    );
    const resEv = await client.query(
      'SELECT * FROM estoque_cbs_evento WHERE lote_id = $1 ORDER BY dt_hora_evento ASC',
      [loteId]
    );
    const resF150 = await client.query(
      'SELECT * FROM estoque_cbs_agrupamento_f150 WHERE lote_id = $1 ORDER BY chave_agrupamento ASC',
      [loteId]
    );
    const resMem = await client.query(
      'SELECT * FROM estoque_cbs_memoria_calculo WHERE lote_id = $1 ORDER BY id ASC',
      [loteId]
    );
    const resCron = await client.query(
      'SELECT * FROM estoque_cbs_cronograma_12x WHERE lote_id = $1 ORDER BY numero_parcela ASC',
      [loteId]
    );
    const resMov = await client.query(
      'SELECT * FROM estoque_cbs_movimentacao_credito WHERE lote_id = $1 ORDER BY competencia ASC, created_at ASC',
      [loteId]
    );
    const resLog = await client.query(
      `SELECT * FROM estoque_cbs_auditoria_log
       WHERE lote_id = $1
       ORDER BY created_at DESC, CASE WHEN acao = 'CABECALHO_LOTE_ATUALIZADO' THEN 0 ELSE 1 END, ctid DESC`,
      [loteId]
    );

    const dataBaseLog = extrairDataBaseDeLogs(resLog.rows);
    const loteHidratado = dataBaseLog ? mapRowToLote(resLote.rows[0], dataBaseLog) : lote;

    let ultimaConciliacaoSped: ResultadoConciliacaoSpedLote | null = null;
    for (const logRow of resLog.rows) {
      if (logRow.acao === 'CONCILIACAO_SPED_EXECUTADA' && logRow.detalhes_json) {
        try {
          const parsed =
            typeof logRow.detalhes_json === 'string'
              ? (JSON.parse(logRow.detalhes_json) as Record<string, unknown>)
              : (logRow.detalhes_json as Record<string, unknown>);
          if (parsed && typeof parsed === 'object') {
            if (parsed.resultado && typeof parsed.resultado === 'object') {
              ultimaConciliacaoSped = parsed.resultado as ResultadoConciliacaoSpedLote;
              break;
            }
            if (parsed.conciliacaoId && parsed.loteId) {
              ultimaConciliacaoSped = parsed as unknown as ResultadoConciliacaoSpedLote;
              break;
            }
          }
        } catch {
          // Ignora log malformado preservando leitura consistente do lote
        }
      }
    }

    return {
      lote: loteHidratado,
      estabelecimentos: resEstab.rows,
      itens: resItens.rows,
      parcelas: resParcelas.rows,
      detalhesImportacao: resImp.rows,
      composicoes: resComp.rows,
      processos: resProc.rows,
      eventos: resEv.rows,
      agrupamentosF150: resF150.rows,
      memorias: resMem.rows,
      cronograma12x: resCron.rows,
      movimentacoes: resMov.rows,
      auditoriaLog: resLog.rows,
      ultimaConciliacaoSped,
    };
  });
}

export async function listarLotesEstoquePorEmpresa(
  empresaId: string
): Promise<LoteEstoqueCbsRecord[]> {
  const pool = exigirPool();
  const res = await pool.query(
    `SELECT l.*,
            (SELECT COALESCE(a.detalhes_json->'depois'->>'data_base_inventario', a.detalhes_json->>'data_base_inventario')
               FROM estoque_cbs_auditoria_log a
              WHERE a.lote_id = l.id
                AND a.acao IN ('CABECALHO_LOTE_ATUALIZADO', 'LOTE_CRIADO')
                AND COALESCE(a.detalhes_json->'depois'->>'data_base_inventario', a.detalhes_json->>'data_base_inventario') IN ('2027-02-28', '2026-12-31')
              ORDER BY a.created_at DESC, CASE WHEN a.acao = 'CABECALHO_LOTE_ATUALIZADO' THEN 0 ELSE 1 END, a.ctid DESC
              LIMIT 1) AS data_base_log
     FROM estoque_cbs_lote l
     WHERE l.empresa_id = $1
     ORDER BY l.created_at DESC`,
    [empresaId]
  );
  return res.rows.map((r) =>
    mapRowToLote(r, typeof r.data_base_log === 'string' ? r.data_base_log : null)
  );
}

export async function excluirLoteEstoqueCbs(
  loteId: string,
  opcoes?: { permitirExclusaoBloqueadoParaLimpezaTeste?: boolean }
): Promise<boolean> {
  return comTransacao(async (client) => {
    const resLock = await client.query(
      'SELECT status_lote FROM estoque_cbs_lote WHERE id = $1 FOR UPDATE',
      [loteId]
    );
    if (resLock.rows.length === 0) return false;
    const st = String(resLock.rows[0].status_lote ?? '');
    if (
      (st === 'APROVADO' || st === 'TRANSMITIDO') &&
      !opcoes?.permitirExclusaoBloqueadoParaLimpezaTeste
    ) {
      throw new ErroRegraNegocioEstoqueCbs(
        'CONFLITO_LOTE_BLOQUEADO',
        409,
        `Lote em status ${st} não pode ser excluído (guarda obrigatória de 5 anos — Dec. 12.955/2026 art. 610).`
      );
    }
    const res = await client.query('DELETE FROM estoque_cbs_lote WHERE id = $1', [loteId]);
    return (res.rowCount ?? 0) > 0;
  });
}

// ============================================================================
// 3. CARGA TRANSACIONAL DE ESTABELECIMENTOS, ITENS, PARCELAS E IMPORTAÇÃO
// ============================================================================

export async function salvarEstabelecimentosEItensEmLote(
  loteId: string,
  estabelecimentos: EstabelecimentoEstoqueInput[],
  itens: InventarioItemInput[],
  parcelas: ParcelaEstoqueInput[],
  detalhesImportacao: ImportacaoDetalheInput[] = [],
  composicoes: ComposicaoIndustrialInput[] = [],
  usuarioResponsavel: string = 'SISTEMA'
): Promise<{
  estabelecimentosSalvos: number;
  itensSalvos: number;
  parcelasSalvas: number;
  detalhesImportacaoSalvos: number;
  composicoesSalvas: number;
}> {
  const estabsParsed = estabelecimentos.map((e) => EstabelecimentoEstoqueInputSchema.parse(e));
  const itensParsed = itens.map((i) => InventarioItemInputSchema.parse(i));
  const parcelasParsed = parcelas.map((p) => ParcelaEstoqueInputSchema.parse(p));
  const importacoesParsed = detalhesImportacao.map((d) => ImportacaoDetalheInputSchema.parse(d));
  const composicoesParsed = composicoes.map((c) => ComposicaoIndustrialInputSchema.parse(c));

  return comTransacao(async (client) => {
    const resLote = await client.query(
      'SELECT * FROM estoque_cbs_lote WHERE id = $1 FOR UPDATE',
      [loteId]
    );
    if (resLote.rows.length === 0) {
      throw new ErroRegraNegocioEstoqueCbs('LOTE_NAO_ENCONTRADO', 404, 'Lote não encontrado.');
    }
    exigirLoteDesbloqueadoParaEdicao(mapRowToLote(resLote.rows[0]));

    for (const est of estabsParsed) {
      const estId = est.id ?? randomUUID();
      await client.query(
        `INSERT INTO estoque_cbs_estabelecimento (
          id, lote_id, cnpj_estabelecimento, uf, inscricao_estadual, is_matriz
        ) VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT (lote_id, cnpj_estabelecimento) DO UPDATE SET
          uf = EXCLUDED.uf,
          inscricao_estadual = EXCLUDED.inscricao_estadual,
          is_matriz = EXCLUDED.is_matriz`,
        [
          estId,
          loteId,
          est.cnpj_estabelecimento,
          est.uf ?? null,
          est.inscricao_estadual ?? null,
          est.is_matriz,
        ]
      );
    }

    for (const item of itensParsed) {
      const itemId = item.id ?? randomUUID();
      await client.query(
        `INSERT INTO estoque_cbs_inventario_item (
          id, lote_id, estabelecimento_id, cod_deposito, id_item_sku,
          descricao_item, ncm, is_imovel, tipo_item_sped, ind_prop,
          condicao_estado_bem, unidade_medida, quantidade, custo_unitario_irpj,
          custo_total_irpj, ajuste_vrl_avp, cod_cta,
          ativo_contrato_concessionaria, origem_dado
        ) VALUES (
          $1, $2, $3, $4, $5,
          $6, $7, $8, $9, $10,
          $11, $12, $13, $14,
          $15, $16, $17,
          $18, $19
        )
        ON CONFLICT (lote_id, estabelecimento_id, cod_deposito, id_item_sku) DO UPDATE SET
          descricao_item = EXCLUDED.descricao_item,
          ncm = EXCLUDED.ncm,
          is_imovel = EXCLUDED.is_imovel,
          tipo_item_sped = EXCLUDED.tipo_item_sped,
          ind_prop = EXCLUDED.ind_prop,
          condicao_estado_bem = EXCLUDED.condicao_estado_bem,
          unidade_medida = EXCLUDED.unidade_medida,
          quantidade = EXCLUDED.quantidade,
          custo_unitario_irpj = EXCLUDED.custo_unitario_irpj,
          custo_total_irpj = EXCLUDED.custo_total_irpj,
          ajuste_vrl_avp = EXCLUDED.ajuste_vrl_avp,
          cod_cta = EXCLUDED.cod_cta,
          ativo_contrato_concessionaria = EXCLUDED.ativo_contrato_concessionaria,
          origem_dado = EXCLUDED.origem_dado`,
        [
          itemId,
          loteId,
          item.estabelecimento_id,
          item.cod_deposito,
          item.id_item_sku,
          item.descricao_item,
          item.ncm || null,
          item.is_imovel,
          item.tipo_item_sped,
          item.ind_prop,
          item.condicao_estado_bem,
          item.unidade_medida,
          item.quantidade,
          item.custo_unitario_irpj,
          item.custo_total_irpj,
          item.ajuste_vrl_avp,
          item.cod_cta ?? null,
          item.ativo_contrato_concessionaria,
          item.origem_dado,
        ]
      );
    }

    for (const parc of parcelasParsed) {
      const parcelaId = parc.id ?? randomUUID();
      const metaEnr: Record<string, unknown> = {
        ...(parc.metadata_json ?? {}),
      };
      if (parc.cst_pis_entrada) metaEnr.cst_pis_entrada = parc.cst_pis_entrada;
      if (parc.cst_cofins_entrada) metaEnr.cst_cofins_entrada = parc.cst_cofins_entrada;
      if (parc.dt_aquisicao) metaEnr.dt_aquisicao = parc.dt_aquisicao;
      if (parc.em_transito !== undefined) metaEnr.em_transito = parc.em_transito;
      if (parc.custo_mo_ggf_expurgo !== undefined && parc.custo_mo_ggf_expurgo !== null) {
        metaEnr.custo_mo_ggf_expurgo = parc.custo_mo_ggf_expurgo;
      }
      if (parc.valor_devolucao_pre_envio !== undefined && parc.valor_devolucao_pre_envio !== null) {
        metaEnr.valor_devolucao_pre_envio = parc.valor_devolucao_pre_envio;
      }
      const metaJsonFinal = Object.keys(metaEnr).length > 0 ? JSON.stringify(metaEnr) : null;
      await client.query(
        `INSERT INTO estoque_cbs_parcela (
          id, lote_id, inventario_item_id, origem_aquisicao, modalidade_aliquota,
          tipo_fornecedor, cnpj_cpf_fornecedor, tipo_doc_fiscal, chave_doc,
          dt_emissao, dt_entrada, status_sefaz, doc_fiscal_idoneo,
          regime_comprador_aquisicao, regime_entrada_pis_cofins,
          apropriou_cred_2024_2026, pct_elegivel_abertura, qtd_parcela,
          custo_irpj_parcela, desc_est_codigo, cst_pis, cst_cofins,
          status_elegibilidade, motivo_classificacao, regra_id_aplicada,
          alerta_processo_sem_transito, metadata_json
        ) VALUES (
          $1, $2, $3, $4, $5,
          $6, $7, $8, $9,
          $10, $11, $12, $13,
          $14, $15,
          $16, $17, $18,
          $19, $20, $21, $22,
          $23, $24, $25,
          $26, $27::jsonb
        )
        ON CONFLICT (id) DO UPDATE SET
          origem_aquisicao = EXCLUDED.origem_aquisicao,
          modalidade_aliquota = EXCLUDED.modalidade_aliquota,
          tipo_fornecedor = EXCLUDED.tipo_fornecedor,
          cnpj_cpf_fornecedor = EXCLUDED.cnpj_cpf_fornecedor,
          tipo_doc_fiscal = EXCLUDED.tipo_doc_fiscal,
          chave_doc = EXCLUDED.chave_doc,
          dt_emissao = EXCLUDED.dt_emissao,
          dt_entrada = EXCLUDED.dt_entrada,
          status_sefaz = EXCLUDED.status_sefaz,
          doc_fiscal_idoneo = EXCLUDED.doc_fiscal_idoneo,
          regime_comprador_aquisicao = EXCLUDED.regime_comprador_aquisicao,
          regime_entrada_pis_cofins = EXCLUDED.regime_entrada_pis_cofins,
          apropriou_cred_2024_2026 = EXCLUDED.apropriou_cred_2024_2026,
          pct_elegivel_abertura = EXCLUDED.pct_elegivel_abertura,
          qtd_parcela = EXCLUDED.qtd_parcela,
          custo_irpj_parcela = EXCLUDED.custo_irpj_parcela,
          desc_est_codigo = EXCLUDED.desc_est_codigo,
          cst_pis = EXCLUDED.cst_pis,
          cst_cofins = EXCLUDED.cst_cofins,
          status_elegibilidade = EXCLUDED.status_elegibilidade,
          motivo_classificacao = EXCLUDED.motivo_classificacao,
          regra_id_aplicada = EXCLUDED.regra_id_aplicada,
          alerta_processo_sem_transito = EXCLUDED.alerta_processo_sem_transito,
          metadata_json = EXCLUDED.metadata_json`,
        [
          parcelaId,
          loteId,
          parc.inventario_item_id,
          parc.origem_aquisicao,
          parc.modalidade_aliquota,
          parc.tipo_fornecedor,
          parc.cnpj_cpf_fornecedor ?? null,
          parc.tipo_doc_fiscal ?? null,
          parc.chave_doc ?? null,
          parc.dt_emissao ?? null,
          parc.dt_entrada ?? null,
          parc.status_sefaz ?? null,
          parc.doc_fiscal_idoneo,
          parc.regime_comprador_aquisicao ?? null,
          parc.regime_entrada_pis_cofins,
          parc.apropriou_cred_2024_2026,
          parc.pct_elegivel_abertura,
          parc.qtd_parcela,
          parc.custo_irpj_parcela,
          parc.desc_est_codigo ?? null,
          parc.cst_pis ?? null,
          parc.cst_cofins ?? null,
          parc.status_elegibilidade,
          parc.motivo_classificacao ?? null,
          parc.regra_id_aplicada ?? null,
          parc.alerta_processo_sem_transito,
          metaJsonFinal,
        ]
      );
    }

    for (const imp of importacoesParsed) {
      await client.query(
        `INSERT INTO estoque_cbs_importacao_detalhe (
          parcela_id, numero_di_duimp, item_documento_importacao, data_importacao,
          unidade_tributacao_imp, fator_conversao_unid, quantidade_importada,
          quantidade_saldo_elegivel, valor_aduaneiro, pis_imp_efetivamente_pago,
          cofins_imp_paga_bruta, adicional_cofins_art8_p21_pago, aliq_pis_imp,
          aliq_cofins_imp_cheia, aliq_adicional_aplicada, comprovante_recolhimento
        ) VALUES (
          $1, $2, $3, $4,
          $5, $6, $7,
          $8, $9, $10,
          $11, $12, $13,
          $14, $15, $16
        )
        ON CONFLICT (parcela_id) DO UPDATE SET
          numero_di_duimp = EXCLUDED.numero_di_duimp,
          item_documento_importacao = EXCLUDED.item_documento_importacao,
          data_importacao = EXCLUDED.data_importacao,
          unidade_tributacao_imp = EXCLUDED.unidade_tributacao_imp,
          fator_conversao_unid = EXCLUDED.fator_conversao_unid,
          quantidade_importada = EXCLUDED.quantidade_importada,
          quantidade_saldo_elegivel = EXCLUDED.quantidade_saldo_elegivel,
          valor_aduaneiro = EXCLUDED.valor_aduaneiro,
          pis_imp_efetivamente_pago = EXCLUDED.pis_imp_efetivamente_pago,
          cofins_imp_paga_bruta = EXCLUDED.cofins_imp_paga_bruta,
          adicional_cofins_art8_p21_pago = EXCLUDED.adicional_cofins_art8_p21_pago,
          aliq_pis_imp = EXCLUDED.aliq_pis_imp,
          aliq_cofins_imp_cheia = EXCLUDED.aliq_cofins_imp_cheia,
          aliq_adicional_aplicada = EXCLUDED.aliq_adicional_aplicada,
          comprovante_recolhimento = EXCLUDED.comprovante_recolhimento`,
        [
          imp.parcela_id,
          imp.numero_di_duimp,
          imp.item_documento_importacao ?? null,
          imp.data_importacao,
          imp.unidade_tributacao_imp ?? null,
          imp.fator_conversao_unid,
          imp.quantidade_importada,
          imp.quantidade_saldo_elegivel,
          imp.valor_aduaneiro,
          imp.pis_imp_efetivamente_pago,
          imp.cofins_imp_paga_bruta,
          imp.adicional_cofins_art8_p21_pago,
          imp.aliq_pis_imp ?? null,
          imp.aliq_cofins_imp_cheia ?? null,
          imp.aliq_adicional_aplicada ?? null,
          imp.comprovante_recolhimento ?? null,
        ]
      );
    }

    for (const comp of composicoesParsed) {
      const compId = comp.id ?? randomUUID();
      await client.query(
        `INSERT INTO estoque_cbs_composicao_industrial (
          id, lote_id, inventario_item_id, componente_parcela_id,
          tipo_componente, descricao_componente, quantidade_empregada,
          custo_empregado, elegivel_composicao
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        ON CONFLICT (id) DO UPDATE SET
          componente_parcela_id = EXCLUDED.componente_parcela_id,
          tipo_componente = EXCLUDED.tipo_componente,
          descricao_componente = EXCLUDED.descricao_componente,
          quantidade_empregada = EXCLUDED.quantidade_empregada,
          custo_empregado = EXCLUDED.custo_empregado,
          elegivel_composicao = EXCLUDED.elegivel_composicao`,
        [
          compId,
          loteId,
          comp.inventario_item_id,
          comp.componente_parcela_id ?? null,
          comp.tipo_componente,
          comp.descricao_componente,
          comp.quantidade_empregada,
          comp.custo_empregado,
          comp.elegivel_composicao,
        ]
      );
    }

    const resumoCarga = {
      estabelecimentosSalvos: estabsParsed.length,
      itensSalvos: itensParsed.length,
      parcelasSalvas: parcelasParsed.length,
      detalhesImportacaoSalvos: importacoesParsed.length,
      composicoesSalvas: composicoesParsed.length,
    };

    await client.query('UPDATE estoque_cbs_lote SET updated_at = now() WHERE id = $1', [loteId]);
    await client.query(
      `INSERT INTO estoque_cbs_auditoria_log (
        id, lote_id, acao, usuario_responsavel, detalhes_json, content_hash_sha256
      ) VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
      [
        randomUUID(),
        loteId,
        'CARGA_INVENTARIO_PARCELAS',
        usuarioResponsavel,
        JSON.stringify(resumoCarga),
        sha256Canonico(resumoCarga),
      ]
    );

    return resumoCarga;
  });
}

// ============================================================================
// 4. PROCESSOS REFERENCIADOS (F159) E EVENTOS SUBSEQUENTES (ART. 611)
// ============================================================================

export async function salvarProcessosEEventos(
  loteId: string,
  processos: ProcessoReferenciadoInput[] = [],
  eventos: EventoEstoqueInput[] = [],
  usuarioResponsavel: string = 'SISTEMA'
): Promise<{ processosSalvos: number; eventosSalvos: number }> {
  const processosParsed = processos.map((p) => ProcessoReferenciadoInputSchema.parse(p));
  const eventosParsed = eventos.map((e) => EventoEstoqueInputSchema.parse(e));

  return comTransacao(async (client) => {
    const resLote = await client.query(
      'SELECT * FROM estoque_cbs_lote WHERE id = $1 FOR UPDATE',
      [loteId]
    );
    if (resLote.rows.length === 0) {
      throw new ErroRegraNegocioEstoqueCbs('LOTE_NAO_ENCONTRADO', 404, 'Lote não encontrado.');
    }
    exigirLoteDesbloqueadoParaEdicao(mapRowToLote(resLote.rows[0]));

    for (const proc of processosParsed) {
      const procId = proc.id ?? randomUUID();
      await client.query(
        `INSERT INTO estoque_cbs_processo_referenciado (
          id, lote_id, num_proc, ind_proc, transito_em_julgado,
          dt_transito_em_julgado, ind_nat_acao, desc_dec_jud, dt_sent_adm,
          id_sec_jud, id_vara, escopo_json, aliq_pis_auth, aliq_cofins_auth, cst_auth
        ) VALUES (
          $1, $2, $3, $4, $5,
          $6, $7, $8, $9,
          $10, $11, $12::jsonb, $13, $14, $15
        )
        ON CONFLICT (lote_id, num_proc, ind_proc) DO UPDATE SET
          transito_em_julgado = EXCLUDED.transito_em_julgado,
          dt_transito_em_julgado = EXCLUDED.dt_transito_em_julgado,
          ind_nat_acao = EXCLUDED.ind_nat_acao,
          desc_dec_jud = EXCLUDED.desc_dec_jud,
          dt_sent_adm = EXCLUDED.dt_sent_adm,
          id_sec_jud = EXCLUDED.id_sec_jud,
          id_vara = EXCLUDED.id_vara,
          escopo_json = EXCLUDED.escopo_json,
          aliq_pis_auth = EXCLUDED.aliq_pis_auth,
          aliq_cofins_auth = EXCLUDED.aliq_cofins_auth,
          cst_auth = EXCLUDED.cst_auth`,
        [
          procId,
          loteId,
          proc.num_proc,
          proc.ind_proc,
          proc.transito_em_julgado,
          proc.dt_transito_em_julgado ?? null,
          proc.ind_nat_acao ?? null,
          proc.desc_dec_jud ?? null,
          proc.dt_sent_adm ?? null,
          proc.id_sec_jud ?? null,
          proc.id_vara ?? null,
          JSON.stringify(proc.escopo_json ?? {}),
          proc.aliq_pis_auth ?? null,
          proc.aliq_cofins_auth ?? null,
          proc.cst_auth ?? null,
        ]
      );
    }

    for (const ev of eventosParsed) {
      const evId = ev.id ?? randomUUID();
      await client.query(
        `INSERT INTO estoque_cbs_evento (
          id, lote_id, estabelecimento_id, parcela_id, tipo_evento,
          chave_doc_origem, dt_emissao_origem, chave_doc_evento, dt_hora_evento,
          quantidade_evento, valor_fiscal_evento, momento_corte,
          credito_afetado, status_processamento
        ) VALUES (
          $1, $2, $3, $4, $5,
          $6, $7, $8, $9,
          $10, $11, $12,
          $13, $14
        )
        ON CONFLICT (id) DO UPDATE SET
          estabelecimento_id = EXCLUDED.estabelecimento_id,
          parcela_id = EXCLUDED.parcela_id,
          tipo_evento = EXCLUDED.tipo_evento,
          chave_doc_origem = EXCLUDED.chave_doc_origem,
          dt_emissao_origem = EXCLUDED.dt_emissao_origem,
          chave_doc_evento = EXCLUDED.chave_doc_evento,
          dt_hora_evento = EXCLUDED.dt_hora_evento,
          quantidade_evento = EXCLUDED.quantidade_evento,
          valor_fiscal_evento = EXCLUDED.valor_fiscal_evento,
          momento_corte = EXCLUDED.momento_corte,
          credito_afetado = EXCLUDED.credito_afetado,
          status_processamento = EXCLUDED.status_processamento`,
        [
          evId,
          loteId,
          ev.estabelecimento_id ?? null,
          ev.parcela_id ?? null,
          ev.tipo_evento,
          ev.chave_doc_origem ?? null,
          ev.dt_emissao_origem ?? null,
          ev.chave_doc_evento ?? null,
          ev.dt_hora_evento,
          ev.quantidade_evento,
          ev.valor_fiscal_evento,
          ev.momento_corte,
          ev.credito_afetado,
          ev.status_processamento,
        ]
      );
    }

    const resumoProcEv = {
      processosSalvos: processosParsed.length,
      eventosSalvos: eventosParsed.length,
    };

    await client.query('UPDATE estoque_cbs_lote SET updated_at = now() WHERE id = $1', [loteId]);
    await client.query(
      `INSERT INTO estoque_cbs_auditoria_log (
        id, lote_id, acao, usuario_responsavel, detalhes_json, content_hash_sha256
      ) VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
      [
        randomUUID(),
        loteId,
        'PROCESSOS_E_EVENTOS_SALVOS',
        usuarioResponsavel,
        JSON.stringify(resumoProcEv),
        sha256Canonico(resumoProcEv),
      ]
    );

    return resumoProcEv;
  });
}

// ============================================================================
// 5. PERSISTÊNCIA DO RESULTADO DE APURAÇÃO, CRONOGRAMA 12x E AUDITORIA
// ============================================================================

export async function salvarResultadoApuracao(
  loteId: string,
  resumo: ResumoApuracaoLoteInput,
  agrupamentosF150: AgrupamentoF150Input[],
  memorias: MemoriaCalculoInput[],
  cronograma12x: Cronograma12xInput[],
  movimentacoes: MovimentacaoCreditoInput[],
  usuarioResponsavel: string = 'SISTEMA',
  expectedUpdatedAt?: string | null
): Promise<{
  contentHashSha256: string;
  agrupamentosSalvos: number;
  memoriasSalvas: number;
  parcelasCronogramaSalvas: number;
  movimentacoesSalvas: number;
}> {
  const contentHashSha256 = sha256Canonico({
    loteId,
    resumo,
    agrupamentosF150,
    memorias,
    cronograma12x,
    movimentacoes,
  });

  return comTransacao(async (client) => {
    const resLock = await client.query(
      'SELECT status_lote, updated_at FROM estoque_cbs_lote WHERE id = $1 FOR UPDATE',
      [loteId]
    );
    if (resLock.rows.length === 0) {
      throw new ErroRegraNegocioEstoqueCbs('LOTE_NAO_ENCONTRADO', 404, 'Lote não encontrado.');
    }
    const stAtual = String(resLock.rows[0].status_lote ?? '');
    if (stAtual === 'APROVADO' || stAtual === 'TRANSMITIDO') {
      throw new ErroRegraNegocioEstoqueCbs(
        'LOTE_JA_APROVADO_OU_TRANSMITIDO',
        409,
        `Lote em status ${stAtual} não pode ser reapaurado destrutivamente sobre histórico existente.`
      );
    }
    if (expectedUpdatedAt) {
      const atualIso = new Date(resLock.rows[0].updated_at as string | Date).toISOString();
      const esperadoIso = new Date(expectedUpdatedAt).toISOString();
      if (atualIso !== esperadoIso) {
        throw new ErroRegraNegocioEstoqueCbs(
          'CONFLITO_CONCORRENCIA_LOTE',
          409,
          'O lote foi modificado concorrentemente durante a apuração. Recarregue e execute novamente.'
        );
      }
    }

    // Limpa saídas anteriores na ordem segura de FK antes de regravar o snapshot apurado
    await client.query('DELETE FROM estoque_cbs_memoria_calculo WHERE lote_id = $1', [loteId]);
    await client.query('DELETE FROM estoque_cbs_movimentacao_credito WHERE lote_id = $1', [loteId]);
    await client.query('DELETE FROM estoque_cbs_cronograma_12x WHERE lote_id = $1', [loteId]);
    await client.query('DELETE FROM estoque_cbs_agrupamento_f150 WHERE lote_id = $1', [loteId]);

    for (const agr of agrupamentosF150) {
      const agrId = agr.id ?? randomUUID();
      await client.query(
        `INSERT INTO estoque_cbs_agrupamento_f150 (
          id, lote_id, estabelecimento_id, chave_agrupamento, nat_bc_cred,
          desc_est, modalidade_aliquota, unidade_medida_grupo, cod_cta,
          cst_pis, aliq_pis, cst_cofins, aliq_cofins,
          vl_tot_est, est_imp, vl_bc_est, vl_bc_men_est,
          vl_cred_pis, vl_cred_cofins, credito_legal_apurado,
          credito_escriturado, diferenca_arredondamento, processos_f159_json
        ) VALUES (
          $1, $2, $3, $4, $5,
          $6, $7, $8, $9,
          $10, $11, $12, $13,
          $14, $15, $16, $17,
          $18, $19, $20,
          $21, $22, $23::jsonb
        )`,
        [
          agrId,
          loteId,
          agr.estabelecimento_id,
          agr.chave_agrupamento,
          agr.nat_bc_cred ?? '18',
          agr.desc_est,
          agr.modalidade_aliquota,
          agr.unidade_medida_grupo,
          agr.cod_cta ?? null,
          agr.cst_pis,
          agr.aliq_pis,
          agr.cst_cofins,
          agr.aliq_cofins,
          agr.vl_tot_est,
          agr.est_imp,
          agr.vl_bc_est,
          agr.vl_bc_men_est,
          agr.vl_cred_pis,
          agr.vl_cred_cofins,
          agr.credito_legal_apurado,
          agr.credito_escriturado,
          agr.diferenca_arredondamento,
          JSON.stringify(agr.processos_f159_json ?? []),
        ]
      );
    }

    for (const mem of memorias) {
      const memId = mem.id ?? randomUUID();
      await client.query(
        `INSERT INTO estoque_cbs_memoria_calculo (
          id, lote_id, parcela_id, agrupamento_f150_id, unidade,
          v_tot, est_imp, v_elegivel, pis_mensal, cofins_mensal,
          cbs_total_legal, cbs_contingente_judicial, status_elegibilidade,
          motivo_detalhado, regra_id, content_hash_sha256
        ) VALUES (
          $1, $2, $3, $4, $5,
          $6, $7, $8, $9, $10,
          $11, $12, $13,
          $14, $15, $16
        )`,
        [
          memId,
          loteId,
          mem.parcela_id,
          mem.agrupamento_f150_id ?? null,
          mem.unidade,
          mem.v_tot,
          mem.est_imp,
          mem.v_elegivel,
          mem.pis_mensal,
          mem.cofins_mensal,
          mem.cbs_total_legal,
          mem.cbs_contingente_judicial ?? '0',
          mem.status_elegibilidade,
          mem.motivo_detalhado,
          mem.regra_id ?? null,
          mem.content_hash_sha256,
        ]
      );
    }

    for (const parc of cronograma12x) {
      const cronId = parc.id ?? randomUUID();
      await client.query(
        `INSERT INTO estoque_cbs_cronograma_12x (
          id, lote_id, numero_parcela, competencia, valor_parcela,
          debito_cbs_projetado, valor_utilizado, valor_estornado,
          saldo_disponivel_acumulado, status_parcela
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          cronId,
          loteId,
          parc.numero_parcela,
          parc.competencia,
          parc.valor_parcela,
          parc.debito_cbs_projetado ?? null,
          parc.valor_utilizado ?? '0',
          parc.valor_estornado ?? '0',
          parc.saldo_disponivel_acumulado ?? '0',
          parc.status_parcela ?? 'NAO_APROPRIADO',
        ]
      );
    }

    for (const mov of movimentacoes) {
      const movId = mov.id ?? randomUUID();
      await client.query(
        `INSERT INTO estoque_cbs_movimentacao_credito (
          id, lote_id, cronograma_id, evento_id, estado_credito,
          competencia, valor, observacao
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          movId,
          loteId,
          mov.cronograma_id ?? null,
          mov.evento_id ?? null,
          mov.estado_credito,
          mov.competencia,
          mov.valor,
          mov.observacao ?? null,
        ]
      );
    }

    await client.query(
      `UPDATE estoque_cbs_lote SET
        status_lote = COALESCE($2, status_lote),
        versao_normas = COALESCE($3, versao_normas),
        rfb_sqlite_sha256 = COALESCE($4, rfb_sqlite_sha256),
        content_hash_sha256 = $5,
        credito_legal_total = $6,
        credito_escriturado_total = $7,
        diferenca_arredondamento = $8,
        credito_contingente_judicial = $9,
        aprovado_por = COALESCE($10, aprovado_por),
        aprovado_em = COALESCE($11, aprovado_em),
        updated_at = now()
      WHERE id = $1`,
      [
        loteId,
        resumo.status_lote ?? 'APURADO',
        resumo.versao_normas ?? null,
        resumo.rfb_sqlite_sha256 ?? null,
        contentHashSha256,
        resumo.credito_legal_total,
        resumo.credito_escriturado_total,
        resumo.diferenca_arredondamento,
        resumo.credito_contingente_judicial,
        resumo.aprovado_por ?? null,
        resumo.aprovado_em ?? null,
      ]
    );

    await client.query(
      `INSERT INTO estoque_cbs_auditoria_log (
        id, lote_id, acao, usuario_responsavel, detalhes_json, content_hash_sha256
      ) VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
      [
        randomUUID(),
        loteId,
        'APURACAO_SALVA',
        usuarioResponsavel,
        JSON.stringify({
          credito_legal_total: resumo.credito_legal_total,
          credito_escriturado_total: resumo.credito_escriturado_total,
          diferenca_arredondamento: resumo.diferenca_arredondamento,
          credito_contingente_judicial: resumo.credito_contingente_judicial,
          agrupamentosSalvos: agrupamentosF150.length,
          memoriasSalvas: memorias.length,
          parcelasCronogramaSalvas: cronograma12x.length,
          movimentacoesSalvas: movimentacoes.length,
        }),
        contentHashSha256,
      ]
    );

    return {
      contentHashSha256,
      agrupamentosSalvos: agrupamentosF150.length,
      memoriasSalvas: memorias.length,
      parcelasCronogramaSalvas: cronograma12x.length,
      movimentacoesSalvas: movimentacoes.length,
    };
  });
}

// ============================================================================
// 6. TEMPLATES DE MAPEAMENTO ERP PERSISTENTES
// ============================================================================

export async function salvarTemplateMapeamentoErp(
  input: TemplateErpInput
): Promise<TemplateErpRecord> {
  const parsed = TemplateErpInputSchema.parse(input);
  const id = parsed.id ?? randomUUID();

  return comTransacao(async (client) => {
    const res = await client.query(
      `INSERT INTO estoque_cbs_template_erp (
        id, empresa_id, nome_template, erp_origem, headers_sha256, mapeamento_json
      ) VALUES ($1, $2, $3, $4, $5, $6::jsonb)
      ON CONFLICT ((COALESCE(empresa_id, '__GLOBAL__')), headers_sha256) DO UPDATE SET
        nome_template = EXCLUDED.nome_template,
        erp_origem = EXCLUDED.erp_origem,
        mapeamento_json = EXCLUDED.mapeamento_json,
        updated_at = now()
      RETURNING *`,
      [
        id,
        parsed.empresa_id ?? null,
        parsed.nome_template,
        parsed.erp_origem ?? null,
        parsed.headers_sha256.toLowerCase(),
        JSON.stringify(parsed.mapeamento_json),
      ]
    );
    return mapRowToTemplate(res.rows[0]);
  });
}

export async function buscarTemplateMapeamentoErp(
  empresaId: string | null | undefined,
  headersSha256: string
): Promise<TemplateErpRecord | null> {
  const pool = exigirPool();
  const hashLimpo = String(headersSha256 ?? '').trim().toLowerCase();
  if (!hashLimpo) return null;

  const res = await pool.query(
    `SELECT * FROM estoque_cbs_template_erp
     WHERE headers_sha256 = $1
       AND ($2::text IS NULL OR empresa_id = $2 OR empresa_id IS NULL)
     ORDER BY CASE WHEN empresa_id = $2 THEN 0 ELSE 1 END, updated_at DESC
     LIMIT 1`,
    [hashLimpo, empresaId ?? null]
  );

  if (res.rows.length === 0) return null;
  return mapRowToTemplate(res.rows[0]);
}

export async function excluirTemplateMapeamentoErp(id: string): Promise<boolean> {
  const pool = exigirPool();
  const res = await pool.query('DELETE FROM estoque_cbs_template_erp WHERE id = $1', [id]);
  return (res.rowCount ?? 0) > 0;
}

// ============================================================================
// 7. APROVAÇÃO FISCAL, AUDITORIA DE DOSSIÊ E GESTÃO 12x / ESTORNOS ART. 611
// ============================================================================

export class ErroRegraNegocioEstoqueCbs extends Error {
  public readonly codigo: string;
  public readonly httpStatus: number;

  constructor(codigo: string, httpStatus: number, mensagem: string) {
    super(mensagem);
    this.name = 'ErroRegraNegocioEstoqueCbs';
    this.codigo = codigo;
    this.httpStatus = httpStatus;
  }
}

export interface AprovarLoteInput {
  aprovado_por: string;
  dt_transmissao_efetiva?: string | null;
  ja_transmitiu_f150?: boolean;
  observacao?: string;
}

export interface Resumo9EstadosCredito {
  APURADO: string;
  DECLARADO: string;
  NAO_APROPRIADO: string;
  APROPRIADO: string;
  UTILIZADO: string;
  ESTORNADO: string;
  DISPONIVEL: string;
  SUJEITO_PRESCRICAO: string;
  EM_DISCUSSAO_JUDICIAL: string;
}

export interface Gestao12xLoteResponse {
  lote: LoteEstoqueCbsRecord;
  cronograma12x: Record<string, unknown>[];
  movimentacoes: Record<string, unknown>[];
  eventosPosEnvio: Record<string, unknown>[];
  resumo9Estados: Resumo9EstadosCredito;
}

export interface RegistrarUtilizacao12xInput {
  numero_parcela: number;
  valor_utilizado: string | number;
  debito_cbs_projetado?: string | number | null;
  observacao?: string;
  usuario_responsavel?: string;
}

export interface RegistrarEstornoArt611Input {
  tipo_evento: 'DEV_COMPRA' | 'DEV_VENDA' | 'PERDA_SINISTRO' | 'BONIFICACAO' | 'OUTRO';
  parcela_id?: string | null;
  estabelecimento_id?: string | null;
  chave_doc_origem?: string | null;
  dt_emissao_origem?: string | null;
  chave_doc_evento?: string | null;
  dt_hora_evento: string;
  quantidade_evento: string | number;
  valor_fiscal_evento: string | number;
  aliquota_efetiva_pct?: string | number | null;
  observacao?: string;
  usuario_responsavel?: string;
}

function toDecHalfUp(val: unknown, fallback = '0'): InstanceType<typeof DecimalHalfUp> {
  if (val === null || val === undefined || val === '') return new DecimalHalfUp(fallback);
  const str = String(val).trim().replace(',', '.');
  const d = new DecimalHalfUp(str);
  return d.isFinite() ? d : new DecimalHalfUp(fallback);
}

function round2HalfUp(d: InstanceType<typeof DecimalHalfUp>): InstanceType<typeof DecimalHalfUp> {
  return d.toDecimalPlaces(2, DecimalHalfUp.ROUND_HALF_UP);
}

function calcularResumo9Estados(
  lote: LoteEstoqueCbsRecord,
  cronogramaRows: Record<string, unknown>[],
  movimentacoesRows: Record<string, unknown>[]
): Resumo9EstadosCredito {
  const zero = new DecimalHalfUp(0);
  const apurado = round2HalfUp(toDecHalfUp(lote.credito_escriturado_total ?? '0'));

  let declaradoMov = zero;
  let estornadoMov = zero;
  let prescricaoMov = zero;
  for (const m of movimentacoesRows) {
    const est = String(m.estado_credito ?? '');
    const v = toDecHalfUp(m.valor);
    if (est === 'DECLARADO') declaradoMov = declaradoMov.plus(v);
    else if (est === 'ESTORNADO') estornadoMov = estornadoMov.plus(v);
    else if (est === 'SUJEITO_PRESCRICAO') prescricaoMov = prescricaoMov.plus(v);
  }

  const declarado =
    declaradoMov.gt(zero)
      ? round2HalfUp(declaradoMov)
      : lote.ja_transmitiu_f150 || lote.status_lote === 'TRANSMITIDO'
        ? apurado
        : zero;

  let naoApropriado = zero;
  let apropriado = zero;
  let utilizado = zero;
  let estornadoCron = zero;
  let saldoDisponivel = zero;

  for (const row of cronogramaRows) {
    const vp = toDecHalfUp(row.valor_parcela);
    const vu = toDecHalfUp(row.valor_utilizado);
    const ve = toDecHalfUp(row.valor_estornado);
    const sa = toDecHalfUp(row.saldo_disponivel_acumulado);
    const status = String(row.status_parcela ?? 'NAO_APROPRIADO');
    const liquida = DecimalHalfUp.max(zero, vp.minus(ve));

    utilizado = utilizado.plus(vu);
    estornadoCron = estornadoCron.plus(ve);

    if (status === 'NAO_APROPRIADO') {
      naoApropriado = naoApropriado.plus(liquida);
    } else if (
      status === 'APROPRIADO' ||
      status === 'UTILIZADO' ||
      status === 'PARCIALMENTE_UTILIZADO'
    ) {
      apropriado = apropriado.plus(liquida);
      saldoDisponivel = sa;
    }
  }

  const estornadoTotal = round2HalfUp(DecimalHalfUp.max(estornadoMov, estornadoCron));
  const contingente = round2HalfUp(toDecHalfUp(lote.credito_contingente_judicial ?? '0'));

  return {
    APURADO: apurado.toFixed(2),
    DECLARADO: declarado.toFixed(2),
    NAO_APROPRIADO: round2HalfUp(naoApropriado).toFixed(2),
    APROPRIADO: round2HalfUp(apropriado).toFixed(2),
    UTILIZADO: round2HalfUp(utilizado).toFixed(2),
    ESTORNADO: estornadoTotal.toFixed(2),
    DISPONIVEL: round2HalfUp(DecimalHalfUp.max(zero, saldoDisponivel)).toFixed(2),
    SUJEITO_PRESCRICAO: round2HalfUp(prescricaoMov).toFixed(2),
    EM_DISCUSSAO_JUDICIAL: contingente.toFixed(2),
  };
}

export async function aprovarLoteEstoqueCbs(
  loteId: string,
  input: AprovarLoteInput
): Promise<LoteEstoqueCbsRecord | null> {
  return comTransacao(async (client) => {
    const resLote = await client.query(
      'SELECT * FROM estoque_cbs_lote WHERE id = $1 FOR UPDATE',
      [loteId]
    );
    if (resLote.rows.length === 0) return null;

    const atual = mapRowToLote(resLote.rows[0]);
    if (atual.status_lote === 'RASCUNHO' || atual.credito_escriturado_total === null) {
      throw new ErroRegraNegocioEstoqueCbs(
        'LOTE_NAO_APURADO',
        409,
        'O lote precisa ser apurado antes da aprovação fiscal.'
      );
    }

    const transmitido =
      atual.status_lote === 'TRANSMITIDO' ||
      Boolean(input.ja_transmitiu_f150) ||
      Boolean(input.dt_transmissao_efetiva && input.dt_transmissao_efetiva.trim().length > 0);
    const novoStatus = transmitido ? 'TRANSMITIDO' : 'APROVADO';

    const resUpd = await client.query(
      `UPDATE estoque_cbs_lote SET
        status_lote = $2,
        aprovado_por = $3,
        aprovado_em = now(),
        dt_transmissao_efetiva = COALESCE($4::timestamptz, dt_transmissao_efetiva),
        ja_transmitiu_f150 = COALESCE($5::boolean, ja_transmitiu_f150),
        updated_at = now()
      WHERE id = $1
      RETURNING *`,
      [
        loteId,
        novoStatus,
        input.aprovado_por.trim(),
        input.dt_transmissao_efetiva ?? null,
        input.ja_transmitiu_f150 ?? (transmitido ? true : null),
      ]
    );

    const resLogsDb = await client.query(
      `SELECT acao, detalhes_json FROM estoque_cbs_auditoria_log
       WHERE lote_id = $1 AND acao IN ('CABECALHO_LOTE_ATUALIZADO', 'LOTE_CRIADO')
       ORDER BY created_at DESC, CASE WHEN acao = 'CABECALHO_LOTE_ATUALIZADO' THEN 0 ELSE 1 END, ctid DESC`,
      [loteId]
    );
    const dataBaseAtual = extrairDataBaseDeLogs(resLogsDb.rows) ?? null;

    const loteAtualizado = mapRowToLote(resUpd.rows[0], dataBaseAtual);

    if (transmitido) {
      const resDecl = await client.query(
        `SELECT id FROM estoque_cbs_movimentacao_credito
         WHERE lote_id = $1 AND estado_credito = 'DECLARADO' LIMIT 1`,
        [loteId]
      );
      if (resDecl.rows.length === 0) {
        await client.query(
          `INSERT INTO estoque_cbs_movimentacao_credito (
            id, lote_id, estado_credito, competencia, valor, observacao
          ) VALUES ($1, $2, 'DECLARADO', $3, $4, $5)`,
          [
            randomUUID(),
            loteId,
            loteAtualizado.pa_competencia,
            loteAtualizado.credito_escriturado_total ?? '0.00',
            'Crédito declarado no Registro F150 da EFD-Contribuições (sujeito à homologação — CTN Art. 150).',
          ]
        );
      }
    }

    const detalhes = {
      status_lote: novoStatus,
      aprovado_por: loteAtualizado.aprovado_por,
      dt_transmissao_efetiva: loteAtualizado.dt_transmissao_efetiva,
      ja_transmitiu_f150: loteAtualizado.ja_transmitiu_f150,
      observacao: input.observacao ?? null,
    };

    await client.query(
      `INSERT INTO estoque_cbs_auditoria_log (
        id, lote_id, acao, usuario_responsavel, detalhes_json, content_hash_sha256
      ) VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
      [
        randomUUID(),
        loteId,
        transmitido ? 'LOTE_TRANSMITIDO' : 'LOTE_APROVADO',
        input.aprovado_por.trim(),
        JSON.stringify(detalhes),
        sha256Canonico(detalhes),
      ]
    );

    return loteAtualizado;
  });
}

export async function registrarAuditoriaDossieGerado(
  loteId: string,
  usuarioResponsavel: string,
  detalhes: Record<string, unknown>
): Promise<void> {
  await comTransacao(async (client) => {
    const resLock = await client.query(
      'SELECT status_lote FROM estoque_cbs_lote WHERE id = $1 FOR UPDATE',
      [loteId]
    );
    if (resLock.rows.length === 0) {
      throw new ErroRegraNegocioEstoqueCbs('LOTE_NAO_ENCONTRADO', 404, 'Lote não encontrado.');
    }
    await client.query(
      `INSERT INTO estoque_cbs_auditoria_log (
        id, lote_id, acao, usuario_responsavel, detalhes_json, content_hash_sha256
      ) VALUES ($1, $2, 'DOSSIE_GERADO_WORM', $3, $4::jsonb, $5)`,
      [
        randomUUID(),
        loteId,
        usuarioResponsavel,
        JSON.stringify(detalhes),
        sha256Canonico(detalhes),
      ]
    );
  });
}

export async function obterGestao12xLote(loteId: string): Promise<Gestao12xLoteResponse | null> {
  return comLeituraConsistente(async (client) => {
    const resLote = await client.query('SELECT * FROM estoque_cbs_lote WHERE id = $1', [loteId]);
    if (resLote.rows.length === 0) return null;

    const lote = mapRowToLote(resLote.rows[0]);
    const resCron = await client.query(
      'SELECT * FROM estoque_cbs_cronograma_12x WHERE lote_id = $1 ORDER BY numero_parcela ASC',
      [loteId]
    );
    const resMov = await client.query(
      'SELECT * FROM estoque_cbs_movimentacao_credito WHERE lote_id = $1 ORDER BY created_at ASC',
      [loteId]
    );
    const resEv = await client.query(
      `SELECT * FROM estoque_cbs_evento
       WHERE lote_id = $1 AND momento_corte = 'POS_TRANSMISSAO'
       ORDER BY dt_hora_evento ASC`,
      [loteId]
    );

    return {
      lote,
      cronograma12x: resCron.rows,
      movimentacoes: resMov.rows,
      eventosPosEnvio: resEv.rows,
      resumo9Estados: calcularResumo9Estados(lote, resCron.rows, resMov.rows),
    };
  });
}

async function recalcularESalvarSerie12x(
  client: PoolClient,
  rows: Array<Record<string, unknown>>,
  maxParcelaAtiva: number
): Promise<void> {
  const zero = new DecimalHalfUp(0);
  let saldoSimulado = zero;

  // Passo 1: validação prévia garantindo que nenhuma parcela ativa fique com saldo negativo
  for (const row of rows) {
    const numParc = Number(row.numero_parcela);
    const vp = toDecHalfUp(row.valor_parcela);
    const vu = toDecHalfUp(row.valor_utilizado);
    const ve = toDecHalfUp(row.valor_estornado);
    const liquida = DecimalHalfUp.max(zero, vp.minus(ve));

    if (numParc <= maxParcelaAtiva || vu.gt(zero)) {
      saldoSimulado = saldoSimulado.plus(liquida).minus(vu);
      if (saldoSimulado.lt(zero)) {
        throw new ErroRegraNegocioEstoqueCbs(
          'SALDO_INSUFICIENTE_12X',
          409,
          `Utilização acumulada até a parcela ${numParc} torna o saldo negativo (${saldoSimulado.toFixed(2)}).`
        );
      }
    }
  }

  // Passo 2: persistência determinística
  let saldoAcum = zero;
  for (const row of rows) {
    const numParc = Number(row.numero_parcela);
    const vp = toDecHalfUp(row.valor_parcela);
    const vu = toDecHalfUp(row.valor_utilizado);
    const ve = toDecHalfUp(row.valor_estornado);
    const liquida = DecimalHalfUp.max(zero, vp.minus(ve));

    let novoStatus = String(row.status_parcela ?? 'NAO_APROPRIADO');
    let saldoParcela = zero;

    if (numParc <= maxParcelaAtiva || vu.gt(zero)) {
      saldoAcum = saldoAcum.plus(liquida).minus(vu);
      saldoParcela = saldoAcum;
      if (ve.gte(vp) && vp.gt(zero)) {
        novoStatus = 'ESTORNADO';
      } else if (vu.gt(zero) && saldoAcum.lte(zero)) {
        novoStatus = 'UTILIZADO';
      } else if (vu.gt(zero)) {
        novoStatus = 'PARCIALMENTE_UTILIZADO';
      } else {
        novoStatus = 'APROPRIADO';
      }
    } else if (ve.gte(vp) && vp.gt(zero)) {
      novoStatus = 'ESTORNADO';
    }

    await client.query(
      `UPDATE estoque_cbs_cronograma_12x SET
        valor_utilizado = $2,
        valor_estornado = $3,
        saldo_disponivel_acumulado = $4,
        debito_cbs_projetado = COALESCE($5, debito_cbs_projetado),
        status_parcela = $6
      WHERE id = $1`,
      [
        row.id,
        round2HalfUp(vu).toFixed(2),
        round2HalfUp(ve).toFixed(2),
        round2HalfUp(DecimalHalfUp.max(zero, saldoParcela)).toFixed(2),
        row.debito_cbs_projetado ?? null,
        novoStatus,
      ]
    );
  }
}

export async function registrarUtilizacaoParcela12x(
  loteId: string,
  input: RegistrarUtilizacao12xInput
): Promise<{
  numero_parcela: number;
  valor_utilizado: string;
  saldo_disponivel_pos_lancamento: string;
} | null> {
  const numParcAlvo = Number(input.numero_parcela);
  if (!Number.isInteger(numParcAlvo) || numParcAlvo < 1 || numParcAlvo > 12) {
    throw new ErroRegraNegocioEstoqueCbs(
      'PARCELA_INVALIDA',
      400,
      'numero_parcela deve estar entre 1 e 12.'
    );
  }

  const novoValorUtil = round2HalfUp(toDecHalfUp(input.valor_utilizado));
  if (novoValorUtil.lt(new DecimalHalfUp(0))) {
    throw new ErroRegraNegocioEstoqueCbs(
      'VALOR_UTILIZADO_NEGATIVO',
      400,
      'valor_utilizado não pode ser negativo.'
    );
  }

  return comTransacao(async (client) => {
    const resLote = await client.query('SELECT * FROM estoque_cbs_lote WHERE id = $1 FOR UPDATE', [
      loteId,
    ]);
    if (resLote.rows.length === 0) return null;

    const resCron = await client.query(
      'SELECT * FROM estoque_cbs_cronograma_12x WHERE lote_id = $1 ORDER BY numero_parcela ASC FOR UPDATE',
      [loteId]
    );
    const rows = resCron.rows.map((r) => ({ ...r }));
    const alvo = rows.find((r) => Number(r.numero_parcela) === numParcAlvo);
    if (!alvo) {
      throw new ErroRegraNegocioEstoqueCbs(
        'CRONOGRAMA_INEXISTENTE',
        409,
        'Parcela 12x não encontrada; execute a apuração do lote antes de lançar utilização.'
      );
    }

    const zero = new DecimalHalfUp(0);
    let maxParcelaAtiva = numParcAlvo;
    let poolDisponivelAteAlvo = zero;
    let utilizadoOutrasAteAlvo = zero;

    for (const row of rows) {
      const n = Number(row.numero_parcela);
      const st = String(row.status_parcela ?? 'NAO_APROPRIADO');
      if (st !== 'NAO_APROPRIADO' && n > maxParcelaAtiva) {
        maxParcelaAtiva = n;
      }
      if (n <= numParcAlvo) {
        const vp = toDecHalfUp(row.valor_parcela);
        const ve = toDecHalfUp(row.valor_estornado);
        poolDisponivelAteAlvo = poolDisponivelAteAlvo.plus(DecimalHalfUp.max(zero, vp.minus(ve)));
        if (n !== numParcAlvo) {
          utilizadoOutrasAteAlvo = utilizadoOutrasAteAlvo.plus(toDecHalfUp(row.valor_utilizado));
        }
      }
    }

    const tetoDisponivel = round2HalfUp(
      DecimalHalfUp.max(zero, poolDisponivelAteAlvo.minus(utilizadoOutrasAteAlvo))
    );
    if (novoValorUtil.gt(tetoDisponivel)) {
      throw new ErroRegraNegocioEstoqueCbs(
        'SALDO_INSUFICIENTE_12X',
        409,
        `Utilização solicitada (${novoValorUtil.toFixed(2)}) excede o saldo acumulado disponível até a parcela ${numParcAlvo} (${tetoDisponivel.toFixed(2)}). Vedada antecipação ou ressarcimento em espécie.`
      );
    }

    const valorUtilAnterior = round2HalfUp(toDecHalfUp(alvo.valor_utilizado));
    const deltaUtil = round2HalfUp(novoValorUtil.minus(valorUtilAnterior));

    alvo.valor_utilizado = novoValorUtil.toFixed(2);
    if (input.debito_cbs_projetado !== undefined && input.debito_cbs_projetado !== null) {
      alvo.debito_cbs_projetado = round2HalfUp(toDecHalfUp(input.debito_cbs_projetado)).toFixed(2);
    }

    await recalcularESalvarSerie12x(client, rows, maxParcelaAtiva);

    // Lê saldo acumulado resultante na parcela alvo
    const resSaldo = await client.query(
      'SELECT saldo_disponivel_acumulado FROM estoque_cbs_cronograma_12x WHERE id = $1',
      [alvo.id]
    );
    const saldoPos = String(resSaldo.rows[0]?.saldo_disponivel_acumulado ?? '0.00');

    if (!deltaUtil.eq(zero)) {
      const estadoMov = deltaUtil.gt(zero) ? 'UTILIZADO' : 'DISPONIVEL';
      await client.query(
        `INSERT INTO estoque_cbs_movimentacao_credito (
          id, lote_id, cronograma_id, estado_credito, competencia, valor, observacao
        ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          randomUUID(),
          loteId,
          alvo.id,
          estadoMov,
          String(alvo.competencia),
          deltaUtil.abs().toFixed(2),
          input.observacao ??
            `Compensação exclusiva com débito de CBS na parcela ${numParcAlvo}/12 (ajuste líquido ${deltaUtil.toFixed(2)} — LC 214/2025 art. 381 § 4º).`,
        ]
      );
    }

    await client.query(
      `INSERT INTO estoque_cbs_auditoria_log (
        id, lote_id, acao, usuario_responsavel, detalhes_json, content_hash_sha256
      ) VALUES ($1, $2, 'UTILIZACAO_PARCELA_12X', $3, $4::jsonb, $5)`,
      [
        randomUUID(),
        loteId,
        input.usuario_responsavel ?? 'SISTEMA',
        JSON.stringify({
          numero_parcela: numParcAlvo,
          valor_utilizado: novoValorUtil.toFixed(2),
          saldo_disponivel_acumulado: saldoPos,
        }),
        sha256Canonico({
          loteId,
          numParcAlvo,
          valor: novoValorUtil.toFixed(2),
          saldoPos,
        }),
      ]
    );

    return {
      numero_parcela: numParcAlvo,
      valor_utilizado: novoValorUtil.toFixed(2),
      saldo_disponivel_pos_lancamento: saldoPos,
    };
  });
}

export async function registrarEstornoPosEnvioArt611(
  loteId: string,
  input: RegistrarEstornoArt611Input
): Promise<{
  evento_id: string;
  credito_afetado: string;
  valor_estornado_cronograma: string;
} | null> {
  const qtdEv = toDecHalfUp(input.quantidade_evento);
  const valFiscalEv = round2HalfUp(toDecHalfUp(input.valor_fiscal_evento));
  if (qtdEv.lt(new DecimalHalfUp(0)) || valFiscalEv.lte(new DecimalHalfUp(0))) {
    throw new ErroRegraNegocioEstoqueCbs(
      'EVENTO_ART611_VALOR_INVALIDO',
      400,
      'quantidade_evento >= 0 e valor_fiscal_evento > 0 são obrigatórios para estorno Art. 611.'
    );
  }

  return comTransacao(async (client) => {
    const resLote = await client.query('SELECT * FROM estoque_cbs_lote WHERE id = $1 FOR UPDATE', [
      loteId,
    ]);
    if (resLote.rows.length === 0) return null;

    const lote = mapRowToLote(resLote.rows[0]);
    const zero = new DecimalHalfUp(0);
    const um = new DecimalHalfUp(1);
    let creditoAfetado = zero;

    if (input.parcela_id) {
      const resParcMem = await client.query(
        `SELECT p.qtd_parcela, p.custo_irpj_parcela, m.cbs_total_legal
         FROM estoque_cbs_parcela p
         LEFT JOIN estoque_cbs_memoria_calculo m ON m.parcela_id = p.id
         WHERE p.id = $1 AND p.lote_id = $2
         LIMIT 1`,
        [input.parcela_id, loteId]
      );
      if (resParcMem.rows.length === 0) {
        throw new ErroRegraNegocioEstoqueCbs(
          'PARCELA_ESTOQUE_INEXISTENTE',
          404,
          'parcela_id informada não pertence a este lote.'
        );
      }
      const rowPm = resParcMem.rows[0];
      const qtdParc = toDecHalfUp(rowPm.qtd_parcela);
      const custoParc = toDecHalfUp(rowPm.custo_irpj_parcela);
      const cbsTotal = toDecHalfUp(rowPm.cbs_total_legal);

      let fator = zero;
      if (qtdParc.gt(zero) && qtdEv.gt(zero)) {
        fator = DecimalHalfUp.min(um, qtdEv.div(qtdParc));
      } else if (custoParc.gt(zero)) {
        fator = DecimalHalfUp.min(um, valFiscalEv.div(custoParc));
      }
      creditoAfetado = round2HalfUp(cbsTotal.times(fator));
    } else {
      const aliq = toDecHalfUp(input.aliquota_efetiva_pct ?? '9.25');
      creditoAfetado = round2HalfUp(valFiscalEv.times(aliq).div(100));
    }

    const eventoId = randomUUID();
    await client.query(
      `INSERT INTO estoque_cbs_evento (
        id, lote_id, estabelecimento_id, parcela_id, tipo_evento,
        chave_doc_origem, dt_emissao_origem, chave_doc_evento, dt_hora_evento,
        quantidade_evento, valor_fiscal_evento, momento_corte,
        credito_afetado, status_processamento
      ) VALUES (
        $1, $2, $3, $4, $5,
        $6, $7, $8, $9,
        $10, $11, 'POS_TRANSMISSAO',
        $12, 'ESTORNADO'
      )`,
      [
        eventoId,
        loteId,
        input.estabelecimento_id ?? null,
        input.parcela_id ?? null,
        input.tipo_evento,
        input.chave_doc_origem ?? null,
        input.dt_emissao_origem ?? null,
        input.chave_doc_evento ?? null,
        input.dt_hora_evento,
        qtdEv.toFixed(10),
        valFiscalEv.toFixed(2),
        creditoAfetado.toFixed(2),
      ]
    );

    const resCron = await client.query(
      'SELECT * FROM estoque_cbs_cronograma_12x WHERE lote_id = $1 ORDER BY numero_parcela ASC FOR UPDATE',
      [loteId]
    );
    const rows = resCron.rows.map((r) => ({ ...r }));
    let restanteEstornar = creditoAfetado;
    let totalEstornadoCron = zero;
    let maxParcelaAtiva = 0;

    // Prioriza abatimento em parcelas futuras/não utilizadas (da 12ª para a 1ª)
    for (let i = rows.length - 1; i >= 0; i--) {
      const r = rows[i];
      const n = Number(r.numero_parcela);
      if (String(r.status_parcela ?? 'NAO_APROPRIADO') !== 'NAO_APROPRIADO' && n > maxParcelaAtiva) {
        maxParcelaAtiva = n;
      }
      if (restanteEstornar.lte(zero)) continue;
      const vp = toDecHalfUp(r.valor_parcela);
      const vu = toDecHalfUp(r.valor_utilizado);
      const veAtual = toDecHalfUp(r.valor_estornado);
      const margemAbatimento = DecimalHalfUp.max(zero, vp.minus(vu).minus(veAtual));
      if (margemAbatimento.gt(zero)) {
        const abater = DecimalHalfUp.min(restanteEstornar, margemAbatimento);
        r.valor_estornado = round2HalfUp(veAtual.plus(abater)).toFixed(2);
        restanteEstornar = restanteEstornar.minus(abater);
        totalEstornadoCron = totalEstornadoCron.plus(abater);
      }
    }

    if (rows.length > 0) {
      await recalcularESalvarSerie12x(client, rows, maxParcelaAtiva);
    }

    await client.query(
      `INSERT INTO estoque_cbs_movimentacao_credito (
        id, lote_id, evento_id, estado_credito, competencia, valor, observacao
      ) VALUES ($1, $2, $3, 'ESTORNADO', $4, $5, $6)`,
      [
        randomUUID(),
        loteId,
        eventoId,
        lote.pa_competencia,
        creditoAfetado.toFixed(2),
        input.observacao ??
          `Estorno pós-envio Art. 611 Dec. 12.955/2026 (${input.tipo_evento}; impacto em F150=não).`,
      ]
    );

    const detalhesLog = {
      evento_id: eventoId,
      tipo_evento: input.tipo_evento,
      parcela_id: input.parcela_id ?? null,
      valor_fiscal_evento: valFiscalEv.toFixed(2),
      credito_afetado: creditoAfetado.toFixed(2),
      valor_estornado_cronograma: round2HalfUp(totalEstornadoCron).toFixed(2),
      saldo_estorno_apuracao_assistida: round2HalfUp(restanteEstornar).toFixed(2),
    };

    await client.query(
      `INSERT INTO estoque_cbs_auditoria_log (
        id, lote_id, acao, usuario_responsavel, detalhes_json, content_hash_sha256
      ) VALUES ($1, $2, 'ESTORNO_POS_ENVIO_ART611', $3, $4::jsonb, $5)`,
      [
        randomUUID(),
        loteId,
        input.usuario_responsavel ?? 'SISTEMA',
        JSON.stringify(detalhesLog),
        sha256Canonico(detalhesLog),
      ]
    );

    return {
      evento_id: eventoId,
      credito_afetado: creditoAfetado.toFixed(2),
      valor_estornado_cronograma: round2HalfUp(totalEstornadoCron).toFixed(2),
    };
  });
}

// ============================================================================
// 8. SANEAMENTO FINO PERSISTIDO E ATUALIZAÇÃO DE CABEÇALHO DO LOTE (E7A)
// ============================================================================

function exigirLoteDesbloqueadoParaEdicao(lote: LoteEstoqueCbsRecord): void {
  if (lote.status_lote === 'APROVADO' || lote.status_lote === 'TRANSMITIDO') {
    throw new ErroRegraNegocioEstoqueCbs(
      'CONFLITO_LOTE_BLOQUEADO',
      409,
      `Lote em status ${lote.status_lote} está bloqueado para alterações. Utilize fluxo de retificação ou crie novo lote rascunho.`
    );
  }
}

export async function atualizarCabecalhoLoteEstoqueCbs(
  loteId: string,
  input: AtualizarCabecalhoLoteInput
): Promise<LoteEstoqueCbsRecord | null> {
  const parsed = AtualizarCabecalhoLoteSchema.parse(input);

  return comTransacao(async (client) => {
    const resLote = await client.query(
      'SELECT * FROM estoque_cbs_lote WHERE id = $1 FOR UPDATE',
      [loteId]
    );
    if (resLote.rows.length === 0) return null;

    const atualBase = mapRowToLote(resLote.rows[0]);
    const resLogsDb = await client.query(
      `SELECT acao, detalhes_json FROM estoque_cbs_auditoria_log
       WHERE lote_id = $1 AND acao IN ('CABECALHO_LOTE_ATUALIZADO', 'LOTE_CRIADO')
       ORDER BY created_at DESC, CASE WHEN acao = 'CABECALHO_LOTE_ATUALIZADO' THEN 0 ELSE 1 END, ctid DESC`,
      [loteId]
    );
    const dataBaseAtual = extrairDataBaseDeLogs(resLogsDb.rows) ?? atualBase.dt_inventario;
    const atual = mapRowToLote(resLote.rows[0], dataBaseAtual);
    exigirLoteDesbloqueadoParaEdicao(atual);

    const antes: Record<string, unknown> = {};
    const depois: Record<string, unknown> = {};

    const novoDataBase =
      parsed.dataBaseInventario ?? parsed.dt_inventario ?? (atual.data_base_inventario ?? '2026-12-31');
    const novoCodInc = parsed.cod_inc_trib_2026 ?? atual.cod_inc_trib_2026;
    const novoRegimeCbs = parsed.regime_cbs_2027 ?? atual.regime_cbs_2027;
    const novoRegimeIrpj = parsed.regime_irpj_2026 ?? atual.regime_irpj_2026;
    const novoMetodo = parsed.metodo_custeio ?? atual.metodo_custeio;
    const novoPa = parsed.pa_competencia ?? atual.pa_competencia;
    const mesPa = Number(novoPa.slice(0, 2));
    if (novoDataBase === '2027-02-28' && (mesPa < 3 || mesPa > 8)) {
      throw new ErroRegraNegocioEstoqueCbs(
        'PA_DATA_BASE_INCOMPATIVEL',
        400,
        `Para data-base 2027-02-28 (pós-STF), pa_competencia deve estar entre 032027 e 082027 (recebido: ${novoPa}).`
      );
    }
    if (novoDataBase === '2026-12-31' && (mesPa < 1 || mesPa > 6)) {
      throw new ErroRegraNegocioEstoqueCbs(
        'PA_DATA_BASE_INCOMPATIVEL',
        400,
        `Para data-base opcional 2026-12-31 (IRPJ/ECF), pa_competencia deve estar entre 012027 e 062027 (recebido: ${novoPa}).`
      );
    }
    const novoDtPrev =
      parsed.dt_transmissao_prevista !== undefined
        ? parsed.dt_transmissao_prevista
        : atual.dt_transmissao_prevista;
    const novoCustosInt =
      parsed.possui_custos_integrados !== undefined
        ? parsed.possui_custos_integrados
        : atual.possui_custos_integrados;
    const novoTipoEscrit = parsed.tipo_escrit ?? atual.tipo_escrit;
    const novoNumRec =
      parsed.num_rec_anterior !== undefined ? parsed.num_rec_anterior : atual.num_rec_anterior;

    const pares: Array<[string, unknown, unknown]> = [
      ['data_base_inventario', dataBaseAtual, novoDataBase],
      ['cod_inc_trib_2026', atual.cod_inc_trib_2026, novoCodInc],
      ['regime_cbs_2027', atual.regime_cbs_2027, novoRegimeCbs],
      ['regime_irpj_2026', atual.regime_irpj_2026, novoRegimeIrpj],
      ['metodo_custeio', atual.metodo_custeio, novoMetodo],
      ['pa_competencia', atual.pa_competencia, novoPa],
      ['dt_transmissao_prevista', atual.dt_transmissao_prevista, novoDtPrev],
      ['possui_custos_integrados', atual.possui_custos_integrados, novoCustosInt],
      ['tipo_escrit', atual.tipo_escrit, novoTipoEscrit],
      ['num_rec_anterior', atual.num_rec_anterior, novoNumRec],
    ];
    for (const [k, a, d] of pares) {
      if (a !== d) {
        antes[k] = a;
        depois[k] = d;
      }
    }

    const resUpd = await client.query(
      `UPDATE estoque_cbs_lote SET
        cod_inc_trib_2026 = $2,
        regime_cbs_2027 = $3,
        regime_irpj_2026 = $4,
        metodo_custeio = $5,
        pa_competencia = $6,
        dt_transmissao_prevista = $7,
        possui_custos_integrados = $8,
        tipo_escrit = $9,
        num_rec_anterior = $10,
        updated_at = now()
      WHERE id = $1
      RETURNING *`,
      [
        loteId,
        novoCodInc,
        novoRegimeCbs,
        novoRegimeIrpj,
        novoMetodo,
        novoPa,
        novoDtPrev ?? null,
        novoCustosInt,
        novoTipoEscrit,
        novoNumRec ?? null,
      ]
    );

    const loteAtualizado = mapRowToLote(resUpd.rows[0], novoDataBase);
    const responsavel = parsed.responsavel ?? 'RESPONSAVEL_FISCAL';
    const justificativa =
      parsed.justificativa && parsed.justificativa.length > 0
        ? parsed.justificativa
        : 'Atualização de parâmetros do cabeçalho do lote.';

    const detalhes = {
      sku: 'LOTE_CABECALHO',
      antes,
      depois,
      justificativa,
      responsavel,
    };

    await client.query(
      `INSERT INTO estoque_cbs_auditoria_log (
        id, lote_id, acao, usuario_responsavel, detalhes_json, content_hash_sha256
      ) VALUES ($1, $2, 'CABECALHO_LOTE_ATUALIZADO', $3, $4::jsonb, $5)`,
      [
        randomUUID(),
        loteId,
        responsavel,
        JSON.stringify(detalhes),
        sha256Canonico(detalhes),
      ]
    );

    return loteAtualizado;
  });
}

export async function aplicarSaneamentoFinoParcela(
  loteId: string,
  parcelaId: string,
  input: SaneamentoFinoParcelaInput
): Promise<{
  parcelaAtualizada: Record<string, unknown>;
  itemAtualizado: Record<string, unknown>;
} | null> {
  const parsed = SaneamentoFinoParcelaSchema.parse(input);

  return comTransacao(async (client) => {
    const resLote = await client.query(
      'SELECT * FROM estoque_cbs_lote WHERE id = $1 FOR UPDATE',
      [loteId]
    );
    if (resLote.rows.length === 0) return null;
    const lote = mapRowToLote(resLote.rows[0]);
    exigirLoteDesbloqueadoParaEdicao(lote);

    const resParc = await client.query(
      'SELECT * FROM estoque_cbs_parcela WHERE id = $1 AND lote_id = $2 FOR UPDATE',
      [parcelaId, loteId]
    );
    if (resParc.rows.length === 0) return null;
    const parcAtual = resParc.rows[0] as Record<string, unknown>;

    const resItem = await client.query(
      'SELECT * FROM estoque_cbs_inventario_item WHERE id = $1 AND lote_id = $2 FOR UPDATE',
      [parcAtual.inventario_item_id, loteId]
    );
    if (resItem.rows.length === 0) return null;
    const itemAtual = resItem.rows[0] as Record<string, unknown>;

    const metaAtual: Record<string, unknown> =
      parcAtual.metadata_json && typeof parcAtual.metadata_json === 'object'
        ? { ...(parcAtual.metadata_json as Record<string, unknown>) }
        : {};

    const antes: Record<string, unknown> = {};
    const depois: Record<string, unknown> = {};
    const alteracoesOverride: Record<string, { antes: unknown; depois: unknown }> = {};

    const registrarDiff = (campo: string, oldVal: unknown, newVal: unknown) => {
      if (String(oldVal ?? '') !== String(newVal ?? '')) {
        antes[campo] = oldVal ?? null;
        depois[campo] = newVal ?? null;
        alteracoesOverride[campo] = { antes: oldVal ?? null, depois: newVal ?? null };
      }
    };

    // Campos do inventário item
    const novoTipoItem = parsed.tipo_item_sped ?? String(itemAtual.tipo_item_sped);
    const novoIndProp = parsed.ind_prop !== undefined ? parsed.ind_prop : Number(itemAtual.ind_prop ?? 0);
    const novaCondicao = parsed.condicao_estado_bem ?? String(itemAtual.condicao_estado_bem ?? 'NOVO');
    const novoCodCta =
      parsed.cod_cta !== undefined ? parsed.cod_cta || null : (itemAtual.cod_cta as string | null);

    registrarDiff('tipo_item_sped', itemAtual.tipo_item_sped, novoTipoItem);
    registrarDiff('ind_prop', Number(itemAtual.ind_prop ?? 0), novoIndProp);
    registrarDiff('condicao_estado_bem', itemAtual.condicao_estado_bem, novaCondicao);
    registrarDiff('cod_cta', itemAtual.cod_cta, novoCodCta);

    // Campos da parcela
    const novaOrigem = parsed.origem_aquisicao ?? String(parcAtual.origem_aquisicao);
    const novoTipoForn = parsed.tipo_fornecedor ?? String(parcAtual.tipo_fornecedor);
    const novoRegimeEnt =
      parsed.regime_entrada_pis_cofins ?? String(parcAtual.regime_entrada_pis_cofins);
    const novoPct = parsed.pct_elegivel_abertura ?? String(parcAtual.pct_elegivel_abertura ?? '1');
    const novoDescEst =
      parsed.desc_est_codigo !== undefined
        ? parsed.desc_est_codigo || null
        : (parcAtual.desc_est_codigo as string | null);
    const novoCstPis =
      parsed.cst_pis !== undefined ? parsed.cst_pis || null : (parcAtual.cst_pis as string | null);
    const novoCstCofins =
      parsed.cst_cofins !== undefined
        ? parsed.cst_cofins || null
        : (parcAtual.cst_cofins as string | null);

    // Tratamento de chave_doc e DV Módulo 11
    let novaChave = parcAtual.chave_doc ? String(parcAtual.chave_doc) : null;
    if (parsed.chave_doc !== undefined) {
      if (parsed.chave_doc === null || parsed.chave_doc.trim() === '') {
        novaChave = null;
        metaAtual.chave_dv_invalido = false;
        metaAtual.confirmar_chave_alternativa = false;
      } else {
        const dig = parsed.chave_doc.replace(/\D/g, '').slice(0, 44);
        novaChave = dig || null;
        const dvOk = dig.length === 44 && validarChaveNfeModulo11(dig);
        metaAtual.chave_dv_invalido = !dvOk;
        if (dvOk) {
          metaAtual.confirmar_chave_alternativa = false;
        }
      }
    }
    if (parsed.confirmar_chave_alternativa !== undefined) {
      registrarDiff(
        'confirmar_chave_alternativa',
        Boolean(metaAtual.confirmar_chave_alternativa),
        parsed.confirmar_chave_alternativa
      );
      metaAtual.confirmar_chave_alternativa = parsed.confirmar_chave_alternativa;
    }

    let novoDocIdoneo = Boolean(parcAtual.doc_fiscal_idoneo);
    if (parsed.doc_fiscal_idoneo !== undefined) {
      novoDocIdoneo = parsed.doc_fiscal_idoneo;
    } else if (parsed.chave_doc !== undefined) {
      novoDocIdoneo = Boolean(
        novaChave &&
          !metaAtual.chave_dv_invalido
      ) || Boolean(metaAtual.confirmar_chave_alternativa);
    } else if (parsed.confirmar_chave_alternativa === true) {
      novoDocIdoneo = true;
    }

    if (parsed.decisao_tipo_item_05_06 !== undefined) {
      registrarDiff(
        'decisao_tipo_item_05_06',
        metaAtual.decisao_tipo_item_05_06 ?? 'PENDENTE',
        parsed.decisao_tipo_item_05_06
      );
      if (parsed.decisao_tipo_item_05_06 === 'PENDENTE') {
        delete metaAtual.decisao_tipo_item_05_06;
      } else {
        metaAtual.decisao_tipo_item_05_06 = parsed.decisao_tipo_item_05_06;
      }
    }

    registrarDiff('origem_aquisicao', parcAtual.origem_aquisicao, novaOrigem);
    registrarDiff('tipo_fornecedor', parcAtual.tipo_fornecedor, novoTipoForn);
    registrarDiff('regime_entrada_pis_cofins', parcAtual.regime_entrada_pis_cofins, novoRegimeEnt);
    registrarDiff('pct_elegivel_abertura', parcAtual.pct_elegivel_abertura, novoPct);
    registrarDiff('chave_doc', parcAtual.chave_doc, novaChave);
    registrarDiff('doc_fiscal_idoneo', Boolean(parcAtual.doc_fiscal_idoneo), novoDocIdoneo);
    registrarDiff('desc_est_codigo', parcAtual.desc_est_codigo, novoDescEst);
    registrarDiff('cst_pis', parcAtual.cst_pis, novoCstPis);
    registrarDiff('cst_cofins', parcAtual.cst_cofins, novoCstCofins);

    if (parsed.detalhe_importacao) {
      registrarDiff('detalhe_importacao', 'ANTERIOR', parsed.detalhe_importacao.numero_di_duimp);
    }
    if (parsed.composicao_industrial) {
      registrarDiff(
        'composicao_industrial',
        'ANTERIOR',
        `${parsed.composicao_industrial.length} componente(s)`
      );
    }

    const agoraIso = new Date().toISOString();
    const overridesAnteriores = Array.isArray(metaAtual.overrides) ? metaAtual.overrides : [];
    metaAtual.overrides = [
      ...overridesAnteriores,
      {
        timestamp: agoraIso,
        acao: 'SANEAMENTO_FINO_PARCELA',
        responsavel: parsed.responsavel,
        justificativa: parsed.justificativa,
        alteracoes: alteracoesOverride,
      },
    ];

    const resItemUpd = await client.query(
      `UPDATE estoque_cbs_inventario_item SET
        tipo_item_sped = $2,
        ind_prop = $3,
        condicao_estado_bem = $4,
        cod_cta = $5
      WHERE id = $1
      RETURNING *`,
      [itemAtual.id, novoTipoItem, novoIndProp, novaCondicao, novoCodCta]
    );

    const novoTipoDocFiscal =
      novaOrigem === 'IMPORTADO' && parsed.detalhe_importacao
        ? 'DI'
        : novaChave
          ? 'NFE'
          : (parcAtual.tipo_doc_fiscal as string | null);

    const resParcUpd = await client.query(
      `UPDATE estoque_cbs_parcela SET
        origem_aquisicao = $2,
        tipo_fornecedor = $3,
        tipo_doc_fiscal = $4,
        chave_doc = $5,
        doc_fiscal_idoneo = $6,
        regime_entrada_pis_cofins = $7,
        pct_elegivel_abertura = $8,
        desc_est_codigo = $9,
        cst_pis = $10,
        cst_cofins = $11,
        metadata_json = $12::jsonb
      WHERE id = $1
      RETURNING *`,
      [
        parcelaId,
        novaOrigem,
        novoTipoForn,
        novoTipoDocFiscal,
        novaChave,
        novoDocIdoneo,
        novoRegimeEnt,
        novoPct,
        novoDescEst,
        novoCstPis,
        novoCstCofins,
        JSON.stringify(metaAtual),
      ]
    );

    if (parsed.detalhe_importacao) {
      const imp = parsed.detalhe_importacao;
      await client.query(
        `INSERT INTO estoque_cbs_importacao_detalhe (
          parcela_id, numero_di_duimp, item_documento_importacao, data_importacao,
          unidade_tributacao_imp, fator_conversao_unid, quantidade_importada,
          quantidade_saldo_elegivel, valor_aduaneiro, pis_imp_efetivamente_pago,
          cofins_imp_paga_bruta, adicional_cofins_art8_p21_pago, aliq_pis_imp,
          aliq_cofins_imp_cheia, comprovante_recolhimento
        ) VALUES (
          $1, $2, $3, $4,
          $5, $6, $7,
          $8, $9, $10,
          $11, $12, $13,
          $14, $15
        )
        ON CONFLICT (parcela_id) DO UPDATE SET
          numero_di_duimp = EXCLUDED.numero_di_duimp,
          item_documento_importacao = EXCLUDED.item_documento_importacao,
          data_importacao = EXCLUDED.data_importacao,
          unidade_tributacao_imp = EXCLUDED.unidade_tributacao_imp,
          fator_conversao_unid = EXCLUDED.fator_conversao_unid,
          quantidade_importada = EXCLUDED.quantidade_importada,
          quantidade_saldo_elegivel = EXCLUDED.quantidade_saldo_elegivel,
          valor_aduaneiro = EXCLUDED.valor_aduaneiro,
          pis_imp_efetivamente_pago = EXCLUDED.pis_imp_efetivamente_pago,
          cofins_imp_paga_bruta = EXCLUDED.cofins_imp_paga_bruta,
          adicional_cofins_art8_p21_pago = EXCLUDED.adicional_cofins_art8_p21_pago,
          aliq_pis_imp = EXCLUDED.aliq_pis_imp,
          aliq_cofins_imp_cheia = EXCLUDED.aliq_cofins_imp_cheia,
          comprovante_recolhimento = EXCLUDED.comprovante_recolhimento`,
        [
          parcelaId,
          imp.numero_di_duimp,
          imp.item_documento_importacao ?? null,
          imp.data_importacao,
          imp.unidade_tributacao_imp ?? null,
          imp.fator_conversao_unid,
          imp.quantidade_importada,
          imp.quantidade_saldo_elegivel,
          imp.valor_aduaneiro,
          imp.pis_imp_efetivamente_pago,
          imp.cofins_imp_paga_bruta,
          imp.adicional_cofins_art8_p21_pago,
          imp.aliq_pis_imp ?? null,
          imp.aliq_cofins_imp_cheia ?? null,
          imp.comprovante_recolhimento ?? null,
        ]
      );
    }

    if (parsed.composicao_industrial) {
      await client.query(
        'DELETE FROM estoque_cbs_composicao_industrial WHERE lote_id = $1 AND inventario_item_id = $2',
        [loteId, itemAtual.id]
      );
      for (const comp of parsed.composicao_industrial) {
        const elegComp =
          comp.elegivel_composicao ??
          (comp.tipo_componente === 'MP' || comp.tipo_componente === 'EMBALAGEM');
        await client.query(
          `INSERT INTO estoque_cbs_composicao_industrial (
            id, lote_id, inventario_item_id, componente_parcela_id,
            tipo_componente, descricao_componente, quantidade_empregada,
            custo_empregado, elegivel_composicao
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [
            comp.id ?? randomUUID(),
            loteId,
            itemAtual.id,
            parcelaId,
            comp.tipo_componente,
            comp.descricao_componente,
            comp.quantidade_empregada,
            comp.custo_empregado,
            elegComp,
          ]
        );
      }
    }

    const detalhesLog = {
      sku: String(itemAtual.id_item_sku ?? '-'),
      parcelaId,
      antes,
      depois,
      justificativa: parsed.justificativa,
      responsavel: parsed.responsavel,
      timestamp: agoraIso,
    };

    await client.query('UPDATE estoque_cbs_lote SET updated_at = now() WHERE id = $1', [loteId]);
    await client.query(
      `INSERT INTO estoque_cbs_auditoria_log (
        id, lote_id, acao, usuario_responsavel, detalhes_json, content_hash_sha256
      ) VALUES ($1, $2, 'SANEAMENTO_FINO_PARCELA', $3, $4::jsonb, $5)`,
      [
        randomUUID(),
        loteId,
        parsed.responsavel,
        JSON.stringify(detalhesLog),
        sha256Canonico(detalhesLog),
      ]
    );

    return {
      parcelaAtualizada: resParcUpd.rows[0] as Record<string, unknown>,
      itemAtualizado: resItemUpd.rows[0] as Record<string, unknown>,
    };
  });
}

export async function aplicarSaneamentoEmLoteParcelas(
  loteId: string,
  input: SaneamentoLoteParcelasInput
): Promise<{ parcelasAtualizadas: number; skusAfetados: string[] } | null> {
  const parsed = SaneamentoLoteParcelasSchema.parse(input);
  const idsUnicos = Array.from(new Set(parsed.parcelaIds));

  return comTransacao(async (client) => {
    const resLote = await client.query(
      'SELECT * FROM estoque_cbs_lote WHERE id = $1 FOR UPDATE',
      [loteId]
    );
    if (resLote.rows.length === 0) return null;
    const lote = mapRowToLote(resLote.rows[0]);
    exigirLoteDesbloqueadoParaEdicao(lote);

    const resAlvos = await client.query(
      `SELECT p.*, i.id_item_sku, i.cod_cta
       FROM estoque_cbs_parcela p
       INNER JOIN estoque_cbs_inventario_item i ON i.id = p.inventario_item_id
       WHERE p.lote_id = $1 AND p.id = ANY($2::uuid[])
       FOR UPDATE OF p, i`,
      [loteId, idsUnicos]
    );

    if (resAlvos.rows.length !== idsUnicos.length) {
      throw new ErroRegraNegocioEstoqueCbs(
        'PARCELAS_NAO_ENCONTRADAS_NO_LOTE',
        404,
        'Uma ou mais parcelas informadas não pertencem a este lote.'
      );
    }

    const alt = parsed.alteracoes;
    const agoraIso = new Date().toISOString();
    const skusSet = new Set<string>();
    const itensParaCodCta = new Set<string>();
    const resumoAntes: Record<string, unknown> = {};
    const resumoDepois: Record<string, unknown> = {};

    for (const row of resAlvos.rows as Array<Record<string, unknown>>) {
      const pId = String(row.id);
      const itemId = String(row.inventario_item_id);
      const sku = String(row.id_item_sku ?? '-');
      skusSet.add(sku);
      itensParaCodCta.add(itemId);

      const metaAtual: Record<string, unknown> =
        row.metadata_json && typeof row.metadata_json === 'object'
          ? { ...(row.metadata_json as Record<string, unknown>) }
          : {};

      const alteracoesParc: Record<string, { antes: unknown; depois: unknown }> = {};

      if (alt.regime_entrada_pis_cofins !== undefined) {
        alteracoesParc.regime_entrada_pis_cofins = {
          antes: row.regime_entrada_pis_cofins,
          depois: alt.regime_entrada_pis_cofins,
        };
        resumoAntes.regime_entrada_pis_cofins ??= row.regime_entrada_pis_cofins;
        resumoDepois.regime_entrada_pis_cofins = alt.regime_entrada_pis_cofins;
      }
      if (alt.desc_est_codigo !== undefined) {
        alteracoesParc.desc_est_codigo = {
          antes: row.desc_est_codigo,
          depois: alt.desc_est_codigo || null,
        };
        resumoAntes.desc_est_codigo ??= row.desc_est_codigo;
        resumoDepois.desc_est_codigo = alt.desc_est_codigo || null;
      }
      if (alt.cst_pis !== undefined) {
        alteracoesParc.cst_pis = { antes: row.cst_pis, depois: alt.cst_pis || null };
        resumoAntes.cst_pis ??= row.cst_pis;
        resumoDepois.cst_pis = alt.cst_pis || null;
      }
      if (alt.cst_cofins !== undefined) {
        alteracoesParc.cst_cofins = { antes: row.cst_cofins, depois: alt.cst_cofins || null };
        resumoAntes.cst_cofins ??= row.cst_cofins;
        resumoDepois.cst_cofins = alt.cst_cofins || null;
      }
      if (alt.pct_elegivel_abertura !== undefined) {
        alteracoesParc.pct_elegivel_abertura = {
          antes: row.pct_elegivel_abertura,
          depois: alt.pct_elegivel_abertura,
        };
        resumoAntes.pct_elegivel_abertura ??= row.pct_elegivel_abertura;
        resumoDepois.pct_elegivel_abertura = alt.pct_elegivel_abertura;
      }
      if (alt.confirmar_chave_alternativa !== undefined) {
        const antConf = Boolean(metaAtual.confirmar_chave_alternativa);
        alteracoesParc.confirmar_chave_alternativa = {
          antes: antConf,
          depois: alt.confirmar_chave_alternativa,
        };
        resumoAntes.confirmar_chave_alternativa ??= antConf;
        metaAtual.confirmar_chave_alternativa = alt.confirmar_chave_alternativa;
        resumoDepois.confirmar_chave_alternativa = alt.confirmar_chave_alternativa;
      }
      if (alt.decisao_tipo_item_05_06 !== undefined) {
        alteracoesParc.decisao_tipo_item_05_06 = {
          antes: metaAtual.decisao_tipo_item_05_06 ?? 'PENDENTE',
          depois: alt.decisao_tipo_item_05_06,
        };
        if (alt.decisao_tipo_item_05_06 === 'PENDENTE') {
          delete metaAtual.decisao_tipo_item_05_06;
        } else {
          metaAtual.decisao_tipo_item_05_06 = alt.decisao_tipo_item_05_06;
        }
        resumoDepois.decisao_tipo_item_05_06 = alt.decisao_tipo_item_05_06;
      }

      const novoDocIdoneo =
        alt.doc_fiscal_idoneo !== undefined
          ? alt.doc_fiscal_idoneo
          : alt.confirmar_chave_alternativa === true
            ? true
            : Boolean(row.doc_fiscal_idoneo);

      const overridesAnt = Array.isArray(metaAtual.overrides) ? metaAtual.overrides : [];
      metaAtual.overrides = [
        ...overridesAnt,
        {
          timestamp: agoraIso,
          acao: 'SANEAMENTO_EM_LOTE_PARCELAS',
          responsavel: parsed.responsavel,
          justificativa: parsed.justificativa,
          alteracoes: alteracoesParc,
        },
      ];

      await client.query(
        `UPDATE estoque_cbs_parcela SET
          regime_entrada_pis_cofins = COALESCE($2, regime_entrada_pis_cofins),
          desc_est_codigo = CASE WHEN $3::boolean THEN $4 ELSE desc_est_codigo END,
          cst_pis = CASE WHEN $5::boolean THEN $6 ELSE cst_pis END,
          cst_cofins = CASE WHEN $7::boolean THEN $8 ELSE cst_cofins END,
          pct_elegivel_abertura = COALESCE($9, pct_elegivel_abertura),
          doc_fiscal_idoneo = $10,
          metadata_json = $11::jsonb
        WHERE id = $1`,
        [
          pId,
          alt.regime_entrada_pis_cofins ?? null,
          alt.desc_est_codigo !== undefined,
          alt.desc_est_codigo || null,
          alt.cst_pis !== undefined,
          alt.cst_pis || null,
          alt.cst_cofins !== undefined,
          alt.cst_cofins || null,
          alt.pct_elegivel_abertura ?? null,
          novoDocIdoneo,
          JSON.stringify(metaAtual),
        ]
      );
    }

    if (alt.cod_cta !== undefined && itensParaCodCta.size > 0) {
      resumoAntes.cod_cta = 'VER_LOG_INDIVIDUAL';
      resumoDepois.cod_cta = alt.cod_cta || null;
      await client.query(
        `UPDATE estoque_cbs_inventario_item SET cod_cta = $2
         WHERE lote_id = $1 AND id = ANY($3::uuid[])`,
        [loteId, alt.cod_cta || null, Array.from(itensParaCodCta)]
      );
    }

    const skusAfetados = Array.from(skusSet).sort();
    const detalhesLog = {
      sku: skusAfetados.slice(0, 10).join(', ') + (skusAfetados.length > 10 ? ` (+${skusAfetados.length - 10})` : ''),
      parcelaIds: idsUnicos,
      qtdParcelas: idsUnicos.length,
      antes: resumoAntes,
      depois: resumoDepois,
      justificativa: parsed.justificativa,
      responsavel: parsed.responsavel,
      timestamp: agoraIso,
    };

    await client.query('UPDATE estoque_cbs_lote SET updated_at = now() WHERE id = $1', [loteId]);
    await client.query(
      `INSERT INTO estoque_cbs_auditoria_log (
        id, lote_id, acao, usuario_responsavel, detalhes_json, content_hash_sha256
      ) VALUES ($1, $2, 'SANEAMENTO_EM_LOTE_PARCELAS', $3, $4::jsonb, $5)`,
      [
        randomUUID(),
        loteId,
        parsed.responsavel,
        JSON.stringify(detalhesLog),
        sha256Canonico(detalhesLog),
      ]
    );

    return {
      parcelasAtualizadas: idsUnicos.length,
      skusAfetados,
    };
  });
}

export async function salvarConciliacaoSpedLote(
  loteId: string,
  resultado: ResultadoConciliacaoSpedLote,
  opcoesRaw?: ConciliarSpedOpcoes
): Promise<ResultadoConciliacaoSpedLote> {
  const opcoes = ConciliarSpedOpcoesSchema.parse(opcoesRaw ?? {});
  const querMutar =
    opcoes.aplicarBloqueioAntiDuploCredito ||
    opcoes.aplicarEnriquecimentoBlocoHErp ||
    opcoes.aplicarSugestoesBlocoK ||
    opcoes.reapurarAposConciliar;

  return comTransacao(async (client) => {
    const resLote = await client.query(
      'SELECT * FROM estoque_cbs_lote WHERE id = $1 FOR UPDATE',
      [loteId]
    );
    const rowLote = resLote.rows[0];
    if (!rowLote) {
      throw new ErroRegraNegocioEstoqueCbs(
        'LOTE_NAO_ENCONTRADO',
        404,
        `Lote de estoque CBS "${loteId}" não encontrado.`
      );
    }

    const lote = mapRowToLote(rowLote);
    if (querMutar) {
      exigirLoteDesbloqueadoParaEdicao(lote);
    }

    let bloqueiosAntiDuploCreditoAplicados = 0;
    let parcelasEnriquecidasBlocoH = 0;
    let composicoesBlocoKAplicadas = 0;

    if (opcoes.aplicarBloqueioAntiDuploCredito) {
      const idsBloqueio = Array.from(
        new Set(
          resultado.antiDuploCredito.itens
            .filter((i) => i.bloqueioRecomendado && i.parcelaId)
            .map((i) => i.parcelaId as string)
        )
      );

      for (const parcelaId of idsBloqueio) {
        const resUpd = await client.query(
          `UPDATE estoque_cbs_parcela
             SET apropriou_cred_2024_2026 = TRUE,
                 regime_entrada_pis_cofins = 'NAO_CUMULATIVO',
                 pct_elegivel_abertura = 0,
                 status_elegibilidade = 'INELEGIVEL',
                 motivo_classificacao = 'BLOQUEIO_ANTI_DUPLO_CREDITO_EFD_CONTRIB',
                 regra_id_aplicada = 'CBS_EST_006',
                 metadata_json = COALESCE(metadata_json, '{}'::jsonb) || $3::jsonb
           WHERE id = $1 AND lote_id = $2`,
          [
            parcelaId,
            loteId,
            JSON.stringify({
              conciliacaoId: resultado.conciliacaoId,
              bloqueioAntiDuploCreditoEm: resultado.executadoEm,
            }),
          ]
        );
        bloqueiosAntiDuploCreditoAplicados += resUpd.rowCount ?? 0;
      }
    }

    if (opcoes.aplicarEnriquecimentoBlocoHErp) {
      for (const itemH of resultado.blocoH.itens) {
        const codCtaH = itemH.codCtaBlocoH?.split(',')[0]?.trim() || null;
        const indPropRaw = itemH.indPropBlocoH?.split(',')[0]?.trim();
        const indPropNum =
          indPropRaw === '0' || indPropRaw === '1' || indPropRaw === '2'
            ? Number(indPropRaw)
            : null;
        if (!codCtaH && indPropNum === null) continue;

        const resAntes = await client.query<{ id: string; cod_cta: string | null; ind_prop: number }>(
          `SELECT id, cod_cta, ind_prop
             FROM estoque_cbs_inventario_item
            WHERE lote_id = $1 AND id_item_sku = $2
            FOR UPDATE`,
          [loteId, itemH.codItem]
        );
        if ((resAntes.rowCount ?? 0) === 0) continue;

        const resItem = await client.query<{ id: string }>(
          `UPDATE estoque_cbs_inventario_item
              SET cod_cta = COALESCE(NULLIF(BTRIM(cod_cta), ''), $3),
                  ind_prop = COALESCE($4, ind_prop)
            WHERE lote_id = $1 AND id_item_sku = $2
            RETURNING id`,
          [loteId, itemH.codItem, codCtaH, indPropNum]
        );

        if ((resItem.rowCount ?? 0) > 0) {
          parcelasEnriquecidasBlocoH += resItem.rowCount ?? 0;
          const itemIds = resItem.rows.map((r) => r.id);
          const antesPrimeiro = resAntes.rows[0];
          const metaEnriq = JSON.stringify({
            enriquecimentoBlocoH: {
              conciliacaoId: resultado.conciliacaoId,
              codCtaAntes: antesPrimeiro?.cod_cta ?? null,
              codCtaDepois: antesPrimeiro?.cod_cta || codCtaH,
              indPropAntes: antesPrimeiro?.ind_prop ?? null,
              indPropDepois: indPropNum ?? antesPrimeiro?.ind_prop ?? null,
              executadoEm: resultado.executadoEm,
            },
          });

          // Somente IND_PROP = 2 (propriedade de terceiros) gera glosa automática; IND_PROP = 1 (em poder de terceiros) permanece elegível com trilha.
          if (indPropNum === 2) {
            await client.query(
              `UPDATE estoque_cbs_parcela
                  SET pct_elegivel_abertura = 0,
                      status_elegibilidade = 'INELEGIVEL',
                      motivo_classificacao = 'ESTOQUE_TERCEIROS_IND_PROP_2_BLOCO_H',
                      regra_id_aplicada = 'CBS_EST_004',
                      metadata_json = COALESCE(metadata_json, '{}'::jsonb) || $3::jsonb
                WHERE lote_id = $1 AND inventario_item_id = ANY($2::uuid[])`,
              [loteId, itemIds, metaEnriq]
            );
          } else {
            await client.query(
              `UPDATE estoque_cbs_parcela
                  SET metadata_json = COALESCE(metadata_json, '{}'::jsonb) || $3::jsonb
                WHERE lote_id = $1 AND inventario_item_id = ANY($2::uuid[])`,
              [loteId, itemIds, metaEnriq]
            );
          }
        }
      }
    }

    if (opcoes.aplicarSugestoesBlocoK) {
      const resItensLote = await client.query<{
        id: string;
        id_item_sku: string;
        quantidade: string;
        custo_total_irpj: string;
      }>(
        `SELECT id, id_item_sku, quantidade, custo_total_irpj
           FROM estoque_cbs_inventario_item
          WHERE lote_id = $1`,
        [loteId]
      );
      const mapaItemPorSku = new Map(
        resItensLote.rows.map((r) => [r.id_item_sku, r])
      );

      for (const sug of resultado.blocoK.sugestoes.filter((s) => s.aplicavelDiretamente)) {
        const itemAcabado = mapaItemPorSku.get(sug.codItemAcabado);
        if (!itemAcabado) continue;

        const tipoComp = sug.tipoItemMp === '02' ? 'EMBALAGEM' : 'MP';
        const descrComp = (
          sug.descrMp ? `${sug.codItemMp} - ${sug.descrMp}` : sug.codItemMp
        ).slice(0, 255);

        const exists = await client.query(
          `SELECT 1 FROM estoque_cbs_composicao_industrial
            WHERE lote_id = $1
              AND inventario_item_id = $2
              AND tipo_componente = $3
              AND descricao_componente = $4
            LIMIT 1`,
          [loteId, itemAcabado.id, tipoComp, descrComp]
        );
        if ((exists.rowCount ?? 0) > 0) continue;

        const qtdAcabado = new DecimalHalfUp(itemAcabado.quantidade || '1');
        const qtdEmpregadaTotal = new DecimalHalfUp(sug.qtdConsumoPorUnidade).times(
          qtdAcabado.greaterThan(0) ? qtdAcabado : 1
        );
        let custoEmpregado = new DecimalHalfUp(0);
        if (sug.custoUnitarioMpEstimado) {
          custoEmpregado = qtdEmpregadaTotal.times(sug.custoUnitarioMpEstimado);
        } else {
          const baseIrpj = new DecimalHalfUp(itemAcabado.custo_total_irpj || '0');
          custoEmpregado = baseIrpj.times(sug.fatorSugeridoPct).dividedBy(100);
        }

        await client.query(
          `INSERT INTO estoque_cbs_composicao_industrial (
             id, lote_id, inventario_item_id, componente_parcela_id,
             tipo_componente, descricao_componente, quantidade_empregada,
             custo_empregado, elegivel_composicao
           ) VALUES ($1, $2, $3, NULL, $4, $5, $6, $7, TRUE)`,
          [
            randomUUID(),
            loteId,
            itemAcabado.id,
            tipoComp,
            descrComp,
            qtdEmpregadaTotal.toFixed(6),
            custoEmpregado.toFixed(6),
          ]
        );
        composicoesBlocoKAplicadas += 1;
      }
    }

    const resultadoAtualizado: ResultadoConciliacaoSpedLote = {
      ...resultado,
      aplicacoes: {
        bloqueiosAntiDuploCreditoAplicados,
        parcelasEnriquecidasBlocoH,
        composicoesBlocoKAplicadas,
        // Atualizado apenas após conclusão efetiva da reapuração via Python
        reapuracaoExecutada: false,
      },
    };

    const detalhesLog = {
      responsavel: opcoes.responsavel ?? resultado.responsavel,
      opcoes,
      resultado: resultadoAtualizado,
    };

    await client.query('UPDATE estoque_cbs_lote SET updated_at = now() WHERE id = $1', [loteId]);
    await client.query(
      `INSERT INTO estoque_cbs_auditoria_log (
         id, lote_id, acao, usuario_responsavel, detalhes_json, content_hash_sha256
       ) VALUES ($1, $2, 'CONCILIACAO_SPED_EXECUTADA', $3, $4::jsonb, $5)`,
      [
        randomUUID(),
        loteId,
        opcoes.responsavel ?? resultado.responsavel,
        JSON.stringify(detalhesLog),
        sha256Canonico(resultadoAtualizado),
      ]
    );

    return resultadoAtualizado;
  });
}

export async function confirmarReapuracaoConciliacaoSpedLote(
  loteId: string,
  resultado: ResultadoConciliacaoSpedLote,
  responsavel: string
): Promise<ResultadoConciliacaoSpedLote> {
  const resultadoConfirmado: ResultadoConciliacaoSpedLote = {
    ...resultado,
    aplicacoes: {
      ...resultado.aplicacoes,
      reapuracaoExecutada: true,
    },
  };

  await comTransacao(async (client) => {
    const hashAtualizado = sha256Canonico(resultadoConfirmado);
    const resUpd = await client.query(
      `UPDATE estoque_cbs_auditoria_log
          SET detalhes_json = jsonb_set(
                detalhes_json,
                '{resultado,aplicacoes,reapuracaoExecutada}',
                'true'::jsonb,
                true
              ),
              content_hash_sha256 = $3
        WHERE id = (
          SELECT id
            FROM estoque_cbs_auditoria_log
           WHERE lote_id = $1
             AND acao = 'CONCILIACAO_SPED_EXECUTADA'
             AND detalhes_json->'resultado'->>'conciliacaoId' = $2
           ORDER BY created_at DESC
           LIMIT 1
        )`,
      [loteId, resultado.conciliacaoId, hashAtualizado]
    );
    if ((resUpd.rowCount ?? 0) === 0) {
      await client.query(
        `INSERT INTO estoque_cbs_auditoria_log (
           id, lote_id, acao, usuario_responsavel, detalhes_json, content_hash_sha256
         ) VALUES ($1, $2, 'CONCILIACAO_SPED_EXECUTADA', $3, $4::jsonb, $5)`,
        [
          randomUUID(),
          loteId,
          responsavel,
          JSON.stringify({
            responsavel,
            reapuracaoConfirmada: true,
            resultado: resultadoConfirmado,
          }),
          hashAtualizado,
        ]
      );
    }
  });

  return resultadoConfirmado;
}

export async function registrarAuditoriaSpedModoBMerge(
  loteId: string,
  detalhes: {
    sha256Base: string;
    sha256Enriquecida: string;
    substituirF150Existente: boolean;
    formatoSaida: 'txt' | 'json';
    resumoMerge: Record<string, unknown>;
  },
  usuarioResponsavel = 'SISTEMA'
): Promise<void> {
  const respNormalizado = (usuarioResponsavel ?? 'SISTEMA').trim().slice(0, 120) || 'SISTEMA';
  // Evento estritamente append-only (não altera estoque_cbs_lote.updated_at nem viola trava WORM em lotes APROVADO/TRANSMITIDO).
  await comTransacao(async (client) => {
    await client.query(
      `INSERT INTO estoque_cbs_auditoria_log (
         id, lote_id, acao, usuario_responsavel, detalhes_json, content_hash_sha256
       ) VALUES ($1, $2, 'SPED_MODO_B_MERGE_GERADO', $3, $4::jsonb, $5)`,
      [
        randomUUID(),
        loteId,
        respNormalizado,
        JSON.stringify(detalhes),
        sha256Canonico(detalhes),
      ]
    );
  });
}
