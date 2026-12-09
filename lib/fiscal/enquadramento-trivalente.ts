/**
 * Núcleo Decisório Trivalente (AND / OR / NOT em Lógica de Kleene 'V' | 'F' | 'U') — Etapa E3
 * 100% isomórfico (DEP-1): ZERO imports de node:fs, node:path ou node:crypto.
 * Inclui SHA-256 puro em TypeScript (FIPS 180-4) para replay idempotente via contextoHash.
 */

import {
  validarNoCondicaoLogica,
  type CandidatoRegraAvaliado,
  type ConflitoEvidencia,
  type EntradaEnquadramentoTrivalente,
  type HipoteseElegivelComposicao,
  type NoCondicaoLogica,
  type PredicadoFolha,
  type PredicadoPendenteAvaliacao,
  type RegraCClassTribV4,
  type ResultadoComposicaoNormativa,
  type ResultadoEnquadramentoTrivalenteV4,
  type StatusDecisaoTrivalente,
  type TipoOperacaoObjeto,
  type ValorAtributoFato,
  type ValorTrivalente,
} from '../types/enquadramento-trivalente';
import {
  buscarRegrasVigentesPorAbrangencia,
  consultarCoberturaMultidimensional,
  modeloDfeCompativelComLista,
  normalizarModeloDfe,
  normalizarNbs,
  obterCatalogoRegrasV4,
  regraVigenteNaData,
} from './regras-cclasstrib-catalogo';
import {
  comporHipoteseElegiveis,
  type OpcoesComposicaoNormativa,
} from './composicao-normativa';

// ============================================================================
// 1. TABELA-VERDADE FORMAL DE KLEENE (PROIBIDO XOR PARA NEGAÇÃO)
// ============================================================================

export function kleeneNot(v: ValorTrivalente): ValorTrivalente {
  if (v === 'V') return 'F';
  if (v === 'F') return 'V';
  return 'U';
}

export function kleeneAnd(valores: ValorTrivalente[]): ValorTrivalente {
  if (!Array.isArray(valores) || valores.length === 0) {
    throw new Error('ANTI_VACUIDADE: kleeneAnd não aceita lista vazia.');
  }
  if (valores.includes('F')) return 'F';
  if (valores.every((v) => v === 'V')) return 'V';
  return 'U';
}

export function kleeneOr(valores: ValorTrivalente[]): ValorTrivalente {
  if (!Array.isArray(valores) || valores.length === 0) {
    throw new Error('ANTI_VACUIDADE: kleeneOr não aceita lista vazia.');
  }
  if (valores.includes('V')) return 'V';
  if (valores.every((v) => v === 'F')) return 'F';
  return 'U';
}

// ============================================================================
// 2. HASH DETERMINÍSTICO SHA-256 PURO EM TYPESCRIPT (DEP-1)
// ============================================================================

const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

function encodeUtf8Bytes(str: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < str.length; i++) {
    let c = str.charCodeAt(i);
    if (c < 0x80) {
      bytes.push(c);
    } else if (c < 0x800) {
      bytes.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
      const c2 = str.charCodeAt(++i);
      const cp = 0x10000 + (((c & 0x3ff) << 10) | (c2 & 0x3ff));
      bytes.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f)
      );
    } else {
      bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
  }
  return bytes;
}

/**
 * SHA-256 FIPS 180-4 100% puro em JS/TS (zero dependências Node/WebCrypto).
 */
export function sha256PuroHex(input: string): string {
  const bytes = encodeUtf8Bytes(input);
  const bitLenHi = Math.floor((bytes.length * 8) / 0x100000000);
  const bitLenLo = (bytes.length * 8) >>> 0;

  bytes.push(0x80);
  while ((bytes.length % 64) !== 56) {
    bytes.push(0x00);
  }
  bytes.push((bitLenHi >>> 24) & 0xff, (bitLenHi >>> 16) & 0xff, (bitLenHi >>> 8) & 0xff, bitLenHi & 0xff);
  bytes.push((bitLenLo >>> 24) & 0xff, (bitLenLo >>> 16) & 0xff, (bitLenLo >>> 8) & 0xff, bitLenLo & 0xff);

  const H = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];
  const W = new Array<number>(64);

  for (let offset = 0; offset < bytes.length; offset += 64) {
    for (let i = 0; i < 16; i++) {
      const idx = offset + i * 4;
      W[i] = ((bytes[idx] << 24) | (bytes[idx + 1] << 16) | (bytes[idx + 2] << 8) | bytes[idx + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const s0 = (rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3)) >>> 0;
      const s1 = (rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10)) >>> 0;
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }

    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
      const ch = ((e & f) ^ ((~e) & g)) >>> 0;
      const temp1 = (h + S1 + ch + SHA256_K[i] + W[i]) >>> 0;
      const S0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    H[0] = (H[0] + a) >>> 0;
    H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0;
    H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0;
    H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0;
    H[7] = (H[7] + h) >>> 0;
  }

  return H.map((v) => v.toString(16).padStart(8, '0')).join('');
}

export function serializarJsonCanonico(valor: unknown): string {
  if (valor === null || typeof valor !== 'object') {
    return JSON.stringify(valor);
  }
  if (Array.isArray(valor)) {
    return '[' + valor.map((item) => serializarJsonCanonico(item)).join(',') + ']';
  }
  const obj = valor as Record<string, unknown>;
  const chaves = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return '{' + chaves.map((k) => `${JSON.stringify(k)}:${serializarJsonCanonico(obj[k])}`).join(',') + '}';
}

// ============================================================================
// 3. AVALIADOR DE PREDICADOS E ÁRVORES AND / OR / NOT COM PROVENIÊNCIA
// ============================================================================

function isValorAtributoFato(v: unknown): v is ValorAtributoFato {
  return (
    typeof v === 'object' &&
    v !== null &&
    'proveniencia' in v &&
    'valor' in v &&
    typeof (v as ValorAtributoFato).proveniencia === 'string'
  );
}

function normalizarAtributo(raw: unknown): ValorAtributoFato | null {
  if (raw === undefined || raw === null) return null;
  if (isValorAtributoFato(raw)) return raw;
  if (raw === 'U') {
    return { valor: 'U', proveniencia: 'DESCONHECIDO' };
  }
  return { valor: raw, proveniencia: 'COMPROVADO' };
}

function compararOperador(pred: PredicadoFolha, valorInformado: unknown): boolean {
  let r = false;
  switch (pred.operador) {
    case 'EQ':
      r = valorInformado === pred.valor;
      break;
    case 'NEQ':
      r = valorInformado !== pred.valor;
      break;
    case 'IN':
      r = Array.isArray(pred.valor) && pred.valor.includes(valorInformado);
      break;
    case 'NOT_IN':
      r = Array.isArray(pred.valor) && !pred.valor.includes(valorInformado);
      break;
    case 'EXISTS':
      r = valorInformado !== undefined && valorInformado !== null && valorInformado !== '';
      break;
    case 'GTE':
      r = Number(valorInformado) >= Number(pred.valor);
      break;
    case 'LTE':
      r = Number(valorInformado) <= Number(pred.valor);
      break;
    default:
      r = false;
  }
  return pred.negado ? !r : r;
}

function evidenciaAtendeMinimo(
  proveniencia: ValorAtributoFato['proveniencia'],
  minima: PredicadoFolha['evidenciaMinima']
): boolean {
  if (proveniencia === 'COMPROVADO') return true;
  if (proveniencia === 'DECLARADO') return minima === 'DECLARADO';
  return false;
}

export interface ContextoAvaliacaoNo {
  regraId: string;
  atributos: Record<string, ValorAtributoFato | unknown>;
  emNegacao?: boolean;
  pendentes: PredicadoPendenteAvaliacao[];
  conflitos: ConflitoEvidencia[];
  errosIntegridade: string[];
}

export function avaliarNoCondicaoTrivalente(
  no: NoCondicaoLogica,
  ctx: ContextoAvaliacaoNo
): ValorTrivalente {
  const errosNo = validarNoCondicaoLogica(no, `regra[${ctx.regraId}]`);
  if (errosNo.length > 0) {
    ctx.errosIntegridade.push(...errosNo);
    return 'F';
  }

  if (no.tipo === 'AND') {
    const vals = no.filhos.map((filho) => avaliarNoCondicaoTrivalente(filho, ctx));
    return kleeneAnd(vals);
  }

  if (no.tipo === 'OR') {
    const vals = no.filhos.map((filho) => avaliarNoCondicaoTrivalente(filho, ctx));
    return kleeneOr(vals);
  }

  if (no.tipo === 'NOT') {
    return kleeneNot(
      avaliarNoCondicaoTrivalente(no.filho, {
        ...ctx,
        emNegacao: !ctx.emNegacao,
      })
    );
  }

  // Predicado folha
  const entry = normalizarAtributo(ctx.atributos[no.atributo]);
  if (!entry || entry.proveniencia === 'DESCONHECIDO' || entry.valor === 'U') {
    ctx.pendentes.push({
      regraId: ctx.regraId,
      predicadoId: no.id,
      atributo: no.atributo,
      escopo: no.escopo,
      evidenciaMinima: no.evidenciaMinima,
      motivo: 'DESCONHECIDO',
      perguntaSugerida: no.perguntaSugerida,
      opcoesPermitidas: no.opcoesPermitidas,
    });
    return 'U';
  }

  // Conflito de evidências contraditórias (sem sobrescrita silenciosa)
  if (Array.isArray(entry.valoresConflitantes) && entry.valoresConflitantes.length > 1) {
    const unicos = Array.from(new Set(entry.valoresConflitantes.map((x) => JSON.stringify(x))));
    if (unicos.length > 1) {
      ctx.conflitos.push({
        atributo: no.atributo,
        valores: entry.valoresConflitantes,
        motivo: `Evidências contraditórias recebidas para "${no.atributo}".`,
      });
      return 'U';
    }
  }

  // Atributo REFUTADO: não promove benefício; nega o predicado positivo
  if (entry.proveniencia === 'REFUTADO') {
    const match = compararOperador(no, entry.valor);
    // Se foi refutado exatamente o valor exigido pelo benefício (ou negado em NOT), torna-se F para concessão positiva
    if (ctx.emNegacao) {
      return match ? 'V' : 'F';
    }
    return match ? 'F' : 'V';
  }

  // Proveniência DECLARADO sem comprovação suficiente quando exigido DOCUMENTAL ou CONSULTA_OFICIAL
  if (!evidenciaAtendeMinimo(entry.proveniencia, no.evidenciaMinima)) {
    ctx.pendentes.push({
      regraId: ctx.regraId,
      predicadoId: no.id,
      atributo: no.atributo,
      escopo: no.escopo,
      evidenciaMinima: no.evidenciaMinima,
      motivo: 'EVIDENCIA_INSUFICIENTE_PARA_DECLARACAO',
      perguntaSugerida: no.perguntaSugerida,
      opcoesPermitidas: no.opcoesPermitidas,
    });
    return 'U';
  }

  return compararOperador(no, entry.valor) ? 'V' : 'F';
}

// ============================================================================
// 4. PIPELINE COMPLETO DO NÚCLEO DECISÓRIO TRIVALENTE (PASSOS 0 A 6)
// ============================================================================

export interface OpcoesEnquadramentoTrivalente {
  regrasExtras?: RegraCClassTribV4[];
  composicaoOpcoes?: OpcoesComposicaoNormativa;
}

function limparDigitos(val?: string | null): string {
  return String(val ?? '').replace(/\D/g, '');
}

function normalizarDataIso(data?: string | null, fallback = '2027-01-01'): string {
  const s = String(data ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  return fallback;
}

function regraAtivaNoSistema(regra: RegraCClassTribV4, dataSistemaIso: string): boolean {
  if (regra.vigencia.systemFrom && dataSistemaIso < regra.vigencia.systemFrom) return false;
  if (regra.vigencia.systemTo && dataSistemaIso > regra.vigencia.systemTo) return false;
  return true;
}

function paraHipotese(r: RegraCClassTribV4): HipoteseElegivelComposicao {
  return {
    regraId: r.id,
    cClassTrib: r.cClassTrib,
    cst: r.cst,
    titulo: r.titulo,
    categoria: r.categoria,
    reducaoPct: r.reducaoPct,
    anexoLc214: r.anexoLc214,
    fundamentoLegal: r.fundamentoLegal,
    modelosDfePermitidos: r.modelosDfePermitidos,
    vigencia: r.vigencia,
  };
}

/**
 * Pipeline completo `enquadrarOperacaoTrivalente(entrada, opcoes?)`:
 * - Passo 0: Governança bitemporal + estadoPublicacao
 * - Passo 1: Natureza da Operação antes de benefícios de produto
 * - Passo 2: Abrangência NCM/NBS + Ex-TIPI + exclusões
 * - Passo 3: Verificação independente do modelo DF-e
 * - Passo 4: Classificação de todos os candidatos (ELEGIVEL / POSSIVEL / ELIMINADA)
 * - Passo 5: Composição normativa, cobertura multidimensional e decisão final
 * - Passo 6: Hash criptográfico determinístico (contextoHash) + versões para replay
 */
export function enquadrarOperacaoTrivalente(
  entrada: EntradaEnquadramentoTrivalente,
  opcoes?: OpcoesEnquadramentoTrivalente
): ResultadoEnquadramentoTrivalenteV4 {
  const { regras: catRegras, cobertura: catCob, precedencia: catPrec } = obterCatalogoRegrasV4();
  const ncmLimpo = limparDigitos(entrada.ncm);
  const nbsLimpo = normalizarNbs(entrada.nbs);
  const cibLimpo = String(entrada.cib ?? '').trim();
  const tipoOperacaoObjeto: TipoOperacaoObjeto =
    entrada.tipoOperacaoObjeto || (nbsLimpo.length > 0 ? 'SERVICO' : 'MERCADORIA');
  const dataFato = normalizarDataIso(entrada.dataFatoGerador, '2027-01-01');
  const dataSistema = normalizarDataIso(entrada.dataConhecimentoSistema, catRegras.meta.dataCompilacao);
  const natureza = String(entrada.naturezaOperacao || 'VENDA').trim().toUpperCase();
  const modeloDfe = normalizarModeloDfe(
    entrada.modeloDfe || (tipoOperacaoObjeto === 'MERCADORIA' ? 'NF-e' : 'NFS-e')
  );

  // Passo 2: Cobertura multidimensional & catálogo vigente (Passo 0 aplicado no filtro)
  const cobEntry = consultarCoberturaMultidimensional({
    tributo: 'IBS_CBS',
    tipoOperacaoObjeto,
    jurisdicao: entrada.jurisdicao || 'BR',
    ncmOuNbs: tipoOperacaoObjeto === 'MERCADORIA' ? ncmLimpo : (nbsLimpo || ncmLimpo),
    exTipi: entrada.exTipi ?? null,
    naturezaOperacao: natureza,
    regimeDestinatario: entrada.regimeDestinatario || '*',
    dataFato,
  });

  // Complemento oficial Anexo I item 2 para NCM 04011090 (Leite fluido pasteurizado desnatado)
  const regrasCatalogoBase = buscarRegrasVigentesPorAbrangencia(
    ncmLimpo,
    dataFato,
    natureza,
    entrada.exTipi ?? null,
    { tipoOperacaoObjeto, nbs: nbsLimpo }
  );
  const temLeiteFluido = regrasCatalogoBase.some((r) => r.id === 'ALIM-200003-ANEXO1-LEITE-FLUIDO');
  if (tipoOperacaoObjeto === 'MERCADORIA' && !temLeiteFluido && ncmLimpo === '04011090') {
    const regraLeite = catRegras.regras.find(
      (r) => r.id === 'ALIM-200003-ANEXO1-LEITE-FLUIDO' && r.estadoPublicacao === 'PUBLICADA' && regraVigenteNaData(r.vigencia, dataFato)
    );
    if (regraLeite) {
      regrasCatalogoBase.push(regraLeite);
    }
  }

  const regrasExtrasVigentes = (opcoes?.regrasExtras ?? []).filter((r) => {
    if (r.estadoPublicacao !== 'PUBLICADA') return false;
    if (!regraVigenteNaData(r.vigencia, dataFato)) return false;
    if (r.categoria === 'NATUREZA_OPERACAO') {
      if (!r.naturezasOperacao?.includes(natureza)) return false;
      if (tipoOperacaoObjeto !== 'MERCADORIA' && r.exclusoesNbs?.some((e) => nbsLimpo.startsWith(normalizarNbs(e)))) {
        return false;
      }
      if (tipoOperacaoObjeto === 'MERCADORIA' && r.exclusoesNcm?.some((e) => ncmLimpo.startsWith(limparDigitos(e)))) {
        return false;
      }
      return true;
    }
    if (tipoOperacaoObjeto === 'SERVICO' || tipoOperacaoObjeto === 'IMOVEL') {
      const prefNbs = r.prefixosNbs || [];
      if (prefNbs.length === 0) return false;
      if (r.exclusoesNbs?.some((e) => { const en = normalizarNbs(e); return en.length > 0 && nbsLimpo.startsWith(en); })) {
        return false;
      }
      return prefNbs.some((p) => { const pn = normalizarNbs(p); return pn.length > 0 && nbsLimpo.startsWith(pn); });
    }
    if ((r.tipoOperacaoObjeto || 'MERCADORIA') !== 'MERCADORIA') return false;
    if (r.exclusoesNcm?.some((e) => ncmLimpo.startsWith(limparDigitos(e)))) return false;
    return r.prefixosNcm.length === 0 || r.prefixosNcm.some((p) => ncmLimpo.startsWith(limparDigitos(p)));
  });

  const todasVigentes = [...regrasCatalogoBase, ...regrasExtrasVigentes]
    .filter((r) => r.estadoPublicacao === 'PUBLICADA' && regraVigenteNaData(r.vigencia, dataFato) && regraAtivaNoSistema(r, dataSistema))
    .sort((a, b) => a.prioridadeAvaliacao - b.prioridadeAvaliacao);

  const candidatosPorId = new Map<string, RegraCClassTribV4>();
  for (const r of todasVigentes) {
    candidatosPorId.set(r.id, r);
  }
  const regrasOrdenadas = Array.from(candidatosPorId.values());

  const atributosAvaliacao: Record<string, ValorAtributoFato | unknown> = {
    ...(entrada.atributos || {}),
    naturezaOperacao: entrada.atributos?.naturezaOperacao ?? natureza,
  };

  const conflitosMap = new Map<string, ConflitoEvidencia>();
  for (const conf of entrada.conflitosDeclarados || []) {
    conflitosMap.set(conf.atributo, conf);
  }

  const avaliacaoNaoResidual = regrasOrdenadas
    .filter((r) => r.categoria !== 'RESIDUAL_INTEGRAL')
    .map((regra) => {
      const pendentes: PredicadoPendenteAvaliacao[] = [];
      const conflitosRegra: ConflitoEvidencia[] = [];
      const errosIntegridade: string[] = [];

      const valBruto = avaliarNoCondicaoTrivalente(regra.condicoes, {
        regraId: regra.id,
        atributos: atributosAvaliacao,
        pendentes,
        conflitos: conflitosRegra,
        errosIntegridade,
      });

      const compativelModelo = modeloDfeCompativelComLista(regra.modelosDfePermitidos, modeloDfe);
      const alertaModelo = compativelModelo
        ? undefined
        : `Modelo DF-e "${modeloDfe}" fora dos modelos permitidos (${regra.modelosDfePermitidos.join(', ')}) para cClassTrib ${regra.cClassTrib}.`;

      const regraRestritaServicoOuImovel =
        regra.tipoOperacaoObjeto === 'SERVICO' ||
        regra.tipoOperacaoObjeto === 'IMOVEL' ||
        tipoOperacaoObjeto !== 'MERCADORIA';
      const eliminadaPorModelo = !compativelModelo && regraRestritaServicoOuImovel;

      const val: ValorTrivalente = eliminadaPorModelo ? 'F' : valBruto;
      if (!eliminadaPorModelo) {
        for (const c of conflitosRegra) {
          conflitosMap.set(c.atributo, c);
        }
      }

      const estado = val === 'V' ? 'ELEGIVEL' : val === 'F' ? 'ELIMINADA' : 'POSSIVEL';
      const motivo = eliminadaPorModelo
        ? alertaModelo || `Modelo DF-e "${modeloDfe}" incompatível.`
        : errosIntegridade.length > 0
          ? `Erro de integridade estrutural: ${errosIntegridade.join('; ')}`
          : estado === 'ELEGIVEL'
            ? `Todos os requisitos satisfeitos (V).`
            : estado === 'ELIMINADA'
              ? `Hipótese refutada por condição F.`
              : `Aguardando evidência em ${pendentes.map((p) => p.atributo).join(', ')}.`;

      return {
        regra,
        eliminadaPorModelo,
        candidato: {
          regraId: regra.id,
          cClassTrib: regra.cClassTrib,
          cst: regra.cst,
          titulo: regra.titulo,
          categoria: regra.categoria,
          reducaoPct: regra.reducaoPct,
          estado,
          valorTrivalente: val,
          motivo,
          predicadosPendentes: eliminadaPorModelo ? [] : pendentes,
          dispositivo: regra.fundamentoLegal,
          compativelModeloDfe: compativelModelo,
          alertaModeloDfe: alertaModelo,
        } satisfies CandidatoRegraAvaliado,
      };
    });

  const candidatos = avaliacaoNaoResidual.map((x) => x.candidato);
  const conflitosEvidencia = Array.from(conflitosMap.values());
  const alertasTecnicosModeloDfe = avaliacaoNaoResidual
    .filter(
      (x) =>
        !x.candidato.compativelModeloDfe &&
        x.candidato.alertaModeloDfe &&
        (x.candidato.estado === 'ELEGIVEL' || x.eliminadaPorModelo)
    )
    .map((x) => x.candidato.alertaModeloDfe!);

  // Passo 1 + Passo 4: se houver regra de NATUREZA_OPERACAO elegível (V), descarta benefícios de produto na composição
  const naturezasElegiveis = avaliacaoNaoResidual
    .filter((x) => x.regra.categoria === 'NATUREZA_OPERACAO' && x.candidato.estado === 'ELEGIVEL')
    .map((x) => x.regra);

  const candidatosElegiveis = candidatos.filter((c) => c.estado === 'ELEGIVEL');
  const candidatosPossiveis = candidatos.filter((c) => c.estado === 'POSSIVEL');
  const candidatosEliminados = candidatos.filter((c) => c.estado === 'ELIMINADA');
  const todosPendentes = candidatosPossiveis.flatMap((c) => c.predicadosPendentes);

  const contextoHash = sha256PuroHex(
    serializarJsonCanonico({
      ncm: ncmLimpo,
      ...(entrada.tipoOperacaoObjeto ? { tipoOperacaoObjeto: entrada.tipoOperacaoObjeto } : {}),
      ...(nbsLimpo ? { nbs: nbsLimpo } : {}),
      ...(cibLimpo ? { cib: cibLimpo } : {}),
      exTipi: entrada.exTipi ?? null,
      modeloDfe,
      naturezaOperacao: natureza,
      dataFatoGerador: dataFato,
      dataConhecimentoSistema: dataSistema,
      jurisdicao: entrada.jurisdicao || 'BR',
      regimeDestinatario: entrada.regimeDestinatario || '*',
      atributos: atributosAvaliacao,
      conflitosDeclarados: conflitosEvidencia,
      politicaRisco: entrada.politicaRisco ?? null,
    })
  );

  const versoes = {
    regrasHashSha256: catRegras.meta.hashSha256,
    coberturaHashSha256: catCob.meta.hashSha256,
    precedenciaHashSha256: catPrec.meta.hashSha256,
    versaoCatalogo: catRegras.meta.versao,
    dataConhecimentoSistema: dataSistema,
  };

  // Passo 5: Resolução Final
  // 5A. Conflito explícito de evidência -> REVISAO imediata
  if (conflitosEvidencia.length > 0) {
    return {
      status: 'REVISAO',
      cst: null,
      cClassTrib: null,
      reducaoPct: 0,
      nivelCobertura: cobEntry.nivel,
      coberturaId: cobEntry.id,
      candidatos,
      candidatosElegiveis,
      candidatosPossiveis,
      candidatosEliminados,
      predicadosPendentes: todosPendentes,
      conflitosEvidencia,
      alertasTecnicosModeloDfe,
      composicaoNormativa: null,
      contextoHash,
      versoes,
      motivoFinal: `Conflito de evidências (${conflitosEvidencia.map((c) => c.atributo).join(', ')}) exige revisão manual.`,
    };
  }

  // 5B. Natureza da operação elegível precede produtos (PREC-01)
  if (naturezasElegiveis.length > 0) {
    const compNat = comporHipoteseElegiveis(
      naturezasElegiveis.map(paraHipotese),
      dataFato,
      opcoes?.composicaoOpcoes
    );
    const statusNat: StatusDecisaoTrivalente = compNat.decisao === 'REVISAO' ? 'REVISAO' : 'AUTO';
    return {
      status: statusNat,
      cst: compNat.vencedora?.cst ?? null,
      cClassTrib: compNat.vencedora?.cClassTrib ?? null,
      reducaoPct: compNat.reducaoEfetivaPct,
      nivelCobertura: cobEntry.nivel,
      coberturaId: cobEntry.id,
      candidatos,
      candidatosElegiveis,
      candidatosPossiveis,
      candidatosEliminados,
      predicadosPendentes: todosPendentes,
      conflitosEvidencia,
      alertasTecnicosModeloDfe,
      composicaoNormativa: compNat,
      contextoHash,
      versoes,
      motivoFinal: compNat.motivo,
    };
  }

  // 5C. Há hipóteses elegíveis de produto (ELEGIVEL)
  const regrasElegiveis = avaliacaoNaoResidual
    .filter((x) => x.candidato.estado === 'ELEGIVEL')
    .map((x) => x.regra);

  if (regrasElegiveis.length > 0) {
    const composicao = comporHipoteseElegiveis(
      regrasElegiveis.map(paraHipotese),
      dataFato,
      opcoes?.composicaoOpcoes
    );

    if (composicao.decisao === 'REVISAO') {
      return {
        status: 'REVISAO',
        cst: composicao.conflitantes[0]?.cst ?? null,
        cClassTrib: composicao.conflitantes[0]?.cClassTrib ?? null,
        reducaoPct: composicao.reducaoEfetivaPct,
        nivelCobertura: cobEntry.nivel,
        coberturaId: cobEntry.id,
        candidatos,
        candidatosElegiveis,
        candidatosPossiveis,
        candidatosEliminados,
        predicadosPendentes: todosPendentes,
        conflitosEvidencia,
        alertasTecnicosModeloDfe,
        composicaoNormativa: composicao,
        contextoHash,
        versoes,
        motivoFinal: composicao.motivo,
      };
    }

    // Verifica se há possível concorrente de redução >= à vencedora
    const possiveisConcorrentes = candidatosPossiveis.filter(
      (p) => p.reducaoPct >= composicao.reducaoEfetivaPct
    );
    if (possiveisConcorrentes.length > 0 && composicao.reducaoEfetivaPct < 100) {
      return {
        status: 'CONDICIONADA',
        cst: composicao.vencedora?.cst ?? null,
        cClassTrib: composicao.vencedora?.cClassTrib ?? null,
        reducaoPct: composicao.reducaoEfetivaPct,
        nivelCobertura: cobEntry.nivel,
        coberturaId: cobEntry.id,
        candidatos,
        candidatosElegiveis,
        candidatosPossiveis,
        candidatosEliminados,
        predicadosPendentes: possiveisConcorrentes.flatMap((p) => p.predicadosPendentes),
        conflitosEvidencia,
        alertasTecnicosModeloDfe,
        composicaoNormativa: composicao,
        contextoHash,
        versoes,
        motivoFinal: `Hipótese ${composicao.vencedora?.cClassTrib} elegível, porém existe hipótese mais benéfica possível (${possiveisConcorrentes.map((p) => p.cClassTrib).join(', ')}).`,
      };
    }

    return {
      status: 'AUTO',
      cst: composicao.vencedora?.cst ?? null,
      cClassTrib: composicao.vencedora?.cClassTrib ?? null,
      reducaoPct: composicao.reducaoEfetivaPct,
      nivelCobertura: cobEntry.nivel,
      coberturaId: cobEntry.id,
      candidatos,
      candidatosElegiveis,
      candidatosPossiveis,
      candidatosEliminados,
      predicadosPendentes: todosPendentes,
      conflitosEvidencia,
      alertasTecnicosModeloDfe,
      composicaoNormativa: composicao,
      contextoHash,
      versoes,
      motivoFinal: composicao.motivo,
    };
  }

  // 5D. Nenhuma elegível (V), mas há >= 1 possível (U) -> CONDICIONADA
  if (candidatosPossiveis.length > 0) {
    const principalPossivel = candidatosPossiveis[0];
    return {
      status: 'CONDICIONADA',
      cst: principalPossivel.cst,
      cClassTrib: principalPossivel.cClassTrib,
      reducaoPct: principalPossivel.reducaoPct,
      nivelCobertura: cobEntry.nivel,
      coberturaId: cobEntry.id,
      candidatos,
      candidatosElegiveis,
      candidatosPossiveis,
      candidatosEliminados,
      predicadosPendentes: todosPendentes,
      conflitosEvidencia,
      alertasTecnicosModeloDfe,
      composicaoNormativa: null,
      contextoHash,
      versoes,
      motivoFinal: `Decisão condicionada a confirmação documental/oficial para ${candidatosPossiveis.map((c) => c.cClassTrib).join(', ')}.`,
    };
  }

  // 5E. Todas especiais eliminadas por F (0 elegíveis, 0 possíveis) -> consulta Cobertura Multidimensional antes do residual 000001
  if (cobEntry.nivel === 'CERTIFICADA') {
    return {
      status: 'AUTO',
      cst: '000',
      cClassTrib: '000001',
      reducaoPct: 0,
      nivelCobertura: cobEntry.nivel,
      coberturaId: cobEntry.id,
      candidatos,
      candidatosElegiveis,
      candidatosPossiveis,
      candidatosEliminados,
      predicadosPendentes: [],
      conflitosEvidencia,
      alertasTecnicosModeloDfe,
      composicaoNormativa: null,
      contextoHash,
      versoes,
      motivoFinal: 'Todas as hipóteses especiais refutadas (F) em segmento com cobertura CERTIFICADA -> tributação integral 000/000001.',
    };
  }

  const permiteProvisoria =
    cobEntry.nivel === 'SEM_COBERTURA'
      ? Boolean(entrada.politicaRisco?.permiteProvisoriaRegular)
      : Boolean(entrada.politicaRisco?.permiteProvisoriaRegular && entrada.politicaRisco?.permiteProvisoriaEmParcial);

  return {
    status: permiteProvisoria ? 'PROVISORIA_REGULAR' : 'REVISAO',
    cst: '000',
    cClassTrib: '000001',
    reducaoPct: 0,
    nivelCobertura: cobEntry.nivel,
    coberturaId: cobEntry.id,
    candidatos,
    candidatosElegiveis,
    candidatosPossiveis,
    candidatosEliminados,
    predicadosPendentes: [],
    conflitosEvidencia,
    alertasTecnicosModeloDfe,
    composicaoNormativa: null,
    contextoHash,
    versoes,
    motivoFinal: `Cobertura "${cobEntry.nivel}" impede decisão AUTO residual (000/000001); sinalizado como ${
      permiteProvisoria ? 'PROVISORIA_REGULAR' : 'REVISAO'
    }.`,
  };
}
