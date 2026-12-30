/**
 * Contratos Canônicos e Schemas Zod da Persistência Unificada (Etapa M1).
 * 100% isomórfico (zero imports de node:*, lib/persistencia/*, components/* ou app/*).
 */

import { z } from 'zod';
import type {
  RegApIbsCbsSn,
  VigenciaReformaTributaria,
} from '../fiscal/contexto-temporal-regime';

export type SentidoOrigemSaneamento =
  | 'ENTRADA_TERCEIRO'
  | 'SAIDA_PROPRIA'
  | 'CADASTRO_LOTE';

export type OrigemDecisaoSaneamento =
  | 'SUGESTAO_DETERMINISTICA'
  | 'MANUAL_CONTADOR'
  | 'IA_REVISADA';

export interface CenarioFiscalEmpresaPersistido {
  empresaId: string;
  regimeTributario: string;
  regApIBSCBSSN?: RegApIbsCbsSn;
  anoCalendario: number;
  dataFatoGerador?: string;
  vigencia?: VigenciaReformaTributaria;
  snapshotSha256?: string;
  ufOrigem: string;
  ufDestino: string;
  margemLiquidaPretendidaPct: number;
  despesasComerciaisVariaveisPct: number;
  rbt12: number;
  simularDocumentoInidoneo: boolean;
  aplicarConsultaSefaPr48_2026: boolean;
  perfilClienteSaida?: 'B2B' | 'B2C';
  atualizadoEm: string;
}

export interface DecisaoSaneamentoProduto {
  id: string;
  empresaId: string;
  chaveProduto: string;
  codigoProduto: string;
  descricao: string;
  sentidoOrigem: SentidoOrigemSaneamento;
  ncmEscrituradoEntrada: string;
  ncmSaneadoSaida: string;
  cestSelecionado: string;
  cfopSaidaSelecionado: string;
  cstCsosnSaidaSelecionado: string;
  cBenefSelecionado: string;
  cstIpiSelecionado?: string;
  cstPisCofinsSelecionado?: string;
  cstIbsCbsSelecionado: string;
  cClassTribSelecionado: string;
  origemDecisao: OrigemDecisaoSaneamento;
  justificativaLegal: string;
  confirmadoEm: string;
}

const ACCENTS_RE = /[\u0300-\u036f]/g;

function normalizarTextoChave(valor?: string | null): string {
  return String(valor ?? '')
    .trim()
    .toUpperCase()
    .normalize('NFD')
    .replace(ACCENTS_RE, '')
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function limparDigitos(valor?: string | null): string {
  return String(valor ?? '').replace(/\D/g, '');
}

/**
 * Gera chave determinística para catalogar decisões de saneamento por produto
 * mantendo estabilidade entre reimportações XML, ERP e Lote CSV.
 */
export function gerarChaveProdutoSaneamento(params: {
  codigoProduto?: string | null;
  ncmOriginal?: string | null;
  descricao?: string | null;
}): string {
  const cod = normalizarTextoChave(params.codigoProduto);
  const ncm = limparDigitos(params.ncmOriginal);
  const ncmParte = ncm || 'SEM_NCM';
  const codInvalido =
    !cod || cod === 'S_COD' || cod === 'SCOD' || cod === 'SEM_COD' || cod === '0';

  if (!codInvalido) {
    return `COD:${cod.slice(0, 48)}|NCM:${ncmParte}`;
  }

  const desc = normalizarTextoChave(params.descricao);
  return `DESC:${(desc || 'SEM_DESC').slice(0, 64)}|NCM:${ncmParte}`;
}

const ufSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z]{2}$/, 'UF deve conter exatamente 2 letras.')
  .transform((v) => v.toUpperCase());

export const CenarioFiscalEmpresaInputSchema = z.object({
  empresaId: z.string().trim().min(1, 'empresaId é obrigatório.'),
  regimeTributario: z.string().trim().min(1, 'regimeTributario é obrigatório.'),
  regApIBSCBSSN: z.enum(['0', '1', '2', '']).optional(),
  anoCalendario: z.coerce
    .number()
    .int()
    .min(2020, 'anoCalendario inválido.')
    .max(2040, 'anoCalendario inválido.'),
  dataFatoGerador: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'dataFatoGerador deve ser YYYY-MM-DD.').optional(),
  vigencia: z.enum(['2026', '01-02/2027', '03/2027+', '2029-2033']).optional(),
  snapshotSha256: z.string().trim().max(128).optional(),
  ufOrigem: ufSchema,
  ufDestino: ufSchema,
  margemLiquidaPretendidaPct: z.coerce
    .number()
    .finite()
    .min(0, 'Margem não pode ser negativa.')
    .max(95, 'Margem máxima permitida é 95%.'),
  despesasComerciaisVariaveisPct: z.coerce
    .number()
    .finite()
    .min(0, 'Despesas comerciais não podem ser negativas.')
    .max(95, 'Despesas comerciais máximas permitidas são 95%.'),
  rbt12: z.coerce
    .number()
    .finite()
    .min(0, 'RBT12 não pode ser negativo.'),
  simularDocumentoInidoneo: z.boolean().default(false),
  aplicarConsultaSefaPr48_2026: z.boolean().default(true),
  perfilClienteSaida: z.enum(['B2B', 'B2C']).optional(),
  atualizadoEm: z.string().trim().optional(),
});

export type CenarioFiscalEmpresaInput = z.input<typeof CenarioFiscalEmpresaInputSchema>;

const ncm8OpcionalSchema = z
  .string()
  .optional()
  .default('')
  .transform((v) => limparDigitos(v))
  .refine((v) => v === '' || v.length === 8, {
    message: 'NCM escriturado de entrada deve estar vazio ou conter 8 dígitos.',
  });

const ncm8ObrigatorioSchema = z
  .string()
  .trim()
  .transform((v) => limparDigitos(v))
  .refine((v) => v.length === 8 && !/^0{8}$/.test(v), {
    message: 'ncmSaneadoSaida deve conter 8 dígitos válidos.',
  });

const cestOpcionalSchema = z
  .string()
  .optional()
  .default('')
  .transform((v) => limparDigitos(v))
  .refine((v) => v === '' || v.length === 7, {
    message: 'CEST deve estar vazio ou conter 7 dígitos.',
  });

const cfopOpcionalSchema = z
  .string()
  .optional()
  .default('')
  .transform((v) => limparDigitos(v))
  .refine((v) => v === '' || v.length === 4, {
    message: 'CFOP deve estar vazio ou conter 4 dígitos.',
  });

const cstIcmsOpcionalSchema = z
  .string()
  .optional()
  .default('')
  .transform((v) => limparDigitos(v))
  .refine((v) => v === '' || v.length === 2 || v.length === 3, {
    message: 'CST/CSOSN ICMS deve conter 2 ou 3 dígitos.',
  });

const cstIbsCbsSchema = z
  .string()
  .optional()
  .default('')
  .transform((v) => limparDigitos(v))
  .refine((v) => v === '' || v.length === 3, {
    message: 'CST IBS/CBS deve estar vazio ou conter exatamente 3 dígitos oficiais (DEP-6).',
  });

const cstIpiOpcionalSchema = z
  .string()
  .optional()
  .default('')
  .transform((v) => limparDigitos(v))
  .refine((v) => v === '' || /^(0[0-5]|49|5[0-5]|99)$/.test(v), {
    message: 'CST IPI deve estar vazio ou conter 2 dígitos oficiais válidos.',
  });

const cstPisCofinsOpcionalSchema = z
  .string()
  .optional()
  .default('')
  .transform((v) => limparDigitos(v))
  .refine((v) => v === '' || /^(0[1-9]|49|99)$/.test(v), {
    message: 'CST PIS/COFINS deve estar vazio ou conter 2 dígitos RFB válidos.',
  });

const cClassTribSchema = z
  .string()
  .optional()
  .default('')
  .transform((v) => {
    const clean = String(v ?? '').trim();
    if (!clean) return '';
    return limparDigitos(clean);
  })
  .refine((v) => v === '' || v.length === 6, {
    message: 'cClassTrib deve estar vazio (DEP-6 pendente) ou conter 6 dígitos.',
  });

export const DecisaoSaneamentoInputSchema = z.object({
  id: z.string().trim().optional(),
  empresaId: z.string().trim().min(1, 'empresaId é obrigatório.'),
  chaveProduto: z.string().trim().optional(),
  codigoProduto: z.string().optional().default('').transform((v) => v.trim()),
  descricao: z.string().trim().min(1, 'descricao do produto é obrigatória.'),
  sentidoOrigem: z.enum(['ENTRADA_TERCEIRO', 'SAIDA_PROPRIA', 'CADASTRO_LOTE']),
  ncmEscrituradoEntrada: ncm8OpcionalSchema,
  ncmSaneadoSaida: ncm8ObrigatorioSchema,
  cestSelecionado: cestOpcionalSchema,
  cfopSaidaSelecionado: cfopOpcionalSchema,
  cstCsosnSaidaSelecionado: cstIcmsOpcionalSchema,
  cBenefSelecionado: z
    .string()
    .optional()
    .default('SEM_CBENEF')
    .transform((v) => v.trim().toUpperCase() || 'SEM_CBENEF'),
  cstIpiSelecionado: cstIpiOpcionalSchema,
  cstPisCofinsSelecionado: cstPisCofinsOpcionalSchema,
  cstIbsCbsSelecionado: cstIbsCbsSchema,
  cClassTribSelecionado: cClassTribSchema,
  origemDecisao: z.enum(['SUGESTAO_DETERMINISTICA', 'MANUAL_CONTADOR', 'IA_REVISADA']),
  justificativaLegal: z.string().optional().default('').transform((v) => v.trim()),
  confirmadoEm: z.string().trim().optional(),
});

export type DecisaoSaneamentoInput = z.input<typeof DecisaoSaneamentoInputSchema>;
