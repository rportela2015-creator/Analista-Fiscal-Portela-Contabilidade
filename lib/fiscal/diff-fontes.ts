/**
 * Motor Puro de Diff Estruturado de Fontes Oficiais & Identificação de Decisões Impactadas (Etapa E6)
 * 100% isomórfico (DEP-1): ZERO imports de módulos Node (node:fs, node:path, node:crypto).
 */

import { sha256PuroHex } from './enquadramento-trivalente';

export type TipoFonteDiff = 'CCLASSTRIB_RFB' | 'NCM_SISCOMEX' | 'REGRAS_V4';

export interface ItemAlteradoDiff {
  codigo: string;
  camposAlterados: string[];
  anterior: Record<string, unknown>;
  atual: Record<string, unknown>;
}

export interface ResultadoDiffFonte {
  tipoFonte: TipoFonteDiff;
  versaoAnterior: string | null;
  versaoNova: string | null;
  hashAnterior: string;
  hashNovo: string;
  incluidos: string[];
  alterados: ItemAlteradoDiff[];
  encerrados: string[];
  totalMudancas: number;
  geradoEmIso: string;
}

export interface CandidatoDecisaoDiff {
  regraId?: string;
  cClassTrib?: string | null;
  cclasstrib?: string | null;
  cst?: string | null;
  estado?: string;
}

export interface DecisaoAuditavelParaDiff {
  id: string;
  empresaId?: string;
  produtoChave?: string;
  ncm?: string | null;
  cst?: string | null;
  cClassTrib?: string | null;
  cclasstrib?: string | null;
  status?: string;
  systemTo?: string | null;
  candidatos?: CandidatoDecisaoDiff[];
  contexto?: Record<string, unknown>;
}

export interface DecisaoImpactadaPorDiff {
  decisaoId: string;
  produtoChave: string;
  motivo: string;
  codigosAfetados: string[];
  tipoImpacto: 'ENCERRADO' | 'ALTERADO' | 'INCLUIDO_CORRELATO';
}

export interface ResultadoImpactoDiffDecisoes {
  decisoesImpactadas: DecisaoImpactadaPorDiff[];
  totalAvaliadas: number;
  totalImpactadas: number;
}

interface RegistroCClassTribCanonico {
  codigo: string;
  cst: string;
  descricao: string;
  tipoTratamento: string;
  reducao: boolean;
  df: string[];
  up: string;
}

interface RegistroNcmCanonico {
  codigo: string;
  desc: string;
  ipi: string;
  ipi_nt: number;
  ii: string;
  is: number;
}

function extrairListaCClassTrib(fonte: unknown): RegistroCClassTribCanonico[] {
  const itensBrutos: Record<string, unknown>[] = [];
  if (Array.isArray(fonte)) {
    for (const item of fonte) {
      if (item && typeof item === 'object') itensBrutos.push(item as Record<string, unknown>);
    }
  } else if (fonte && typeof fonte === 'object') {
    const obj = fonte as Record<string, unknown>;
    if (Array.isArray(obj.classificacoes)) {
      for (const item of obj.classificacoes) {
        if (item && typeof item === 'object') itensBrutos.push(item as Record<string, unknown>);
      }
    } else if (Array.isArray(obj.cst)) {
      for (const cstGrupo of obj.cst) {
        if (!cstGrupo || typeof cstGrupo !== 'object') continue;
        const g = cstGrupo as Record<string, unknown>;
        const cstCod = String(g.codigo ?? '').trim();
        const lista = Array.isArray(g.classificacoesTributarias) ? g.classificacoesTributarias : [];
        for (const sub of lista) {
          if (sub && typeof sub === 'object') {
            itensBrutos.push({ cst: cstCod, ...(sub as Record<string, unknown>) });
          }
        }
      }
    }
  }

  const mapa = new Map<string, RegistroCClassTribCanonico>();
  for (const r of itensBrutos) {
    const rawCod = String(r.c ?? r.codigo ?? r.cClassTrib ?? r.cclasstrib ?? '').replace(/\D/g, '');
    if (!rawCod) continue;
    const codigo = rawCod.padStart(6, '0').slice(0, 6);
    const dfArr = Array.isArray(r.df)
      ? r.df.map((d) => String(d).trim()).filter(Boolean).sort()
      : [];
    mapa.set(codigo, {
      codigo,
      cst: String(r.cst ?? '').replace(/\D/g, '').padStart(3, '0').slice(0, 3),
      descricao: String(r.d ?? r.descricao ?? '').trim(),
      tipoTratamento: String(r.tt ?? r.tipoTratamento ?? '').trim(),
      reducao: Boolean(r.red ?? r.reducao ?? false),
      df: dfArr,
      up: String(r.up ?? '').trim(),
    });
  }

  return [...mapa.values()].sort((a, b) => a.codigo.localeCompare(b.codigo));
}

function extrairListaNcm(fonte: unknown): RegistroNcmCanonico[] {
  const itensBrutos: Record<string, unknown>[] = [];
  if (Array.isArray(fonte)) {
    for (const item of fonte) {
      if (item && typeof item === 'object') itensBrutos.push(item as Record<string, unknown>);
    }
  } else if (fonte && typeof fonte === 'object') {
    const obj = fonte as Record<string, unknown>;
    const lista = Array.isArray(obj.records) ? obj.records : Array.isArray(obj.ncms) ? obj.ncms : [];
    for (const item of lista) {
      if (item && typeof item === 'object') itensBrutos.push(item as Record<string, unknown>);
    }
  }

  const mapa = new Map<string, RegistroNcmCanonico>();
  for (const r of itensBrutos) {
    const codigo = String(r.d8 ?? r.ncm ?? r.codigo ?? '').replace(/\D/g, '').slice(0, 8);
    if (codigo.length !== 8) continue;
    mapa.set(codigo, {
      codigo,
      desc: String(r.desc ?? r.descricao ?? '').trim(),
      ipi: r.ipi === null || r.ipi === undefined ? '' : String(r.ipi),
      ipi_nt: Number(r.ipi_nt ?? 0),
      ii: r.ii === null || r.ii === undefined ? '' : String(r.ii),
      is: Number(r.is ?? 0),
    });
  }

  return [...mapa.values()].sort((a, b) => a.codigo.localeCompare(b.codigo));
}

function compararCampos(
  anterior: Record<string, unknown>,
  atual: Record<string, unknown>,
  campos: string[]
): string[] {
  const alterados: string[] = [];
  for (const campo of campos) {
    const vAnt = anterior[campo];
    const vAtu = atual[campo];
    if (JSON.stringify(vAnt) !== JSON.stringify(vAtu)) {
      alterados.push(campo);
    }
  }
  return alterados;
}

/**
 * Calcula diff estruturado entre duas versões da tabela cClassTrib (reforma.json).
 */
export function calcularDiffTabelaCClassTrib(
  anterior: unknown,
  atual: unknown,
  opts?: { versaoAnterior?: string; versaoNova?: string; geradoEmIso?: string }
): ResultadoDiffFonte {
  const listaAnt = extrairListaCClassTrib(anterior);
  const listaAtu = extrairListaCClassTrib(atual);
  const mapAnt = new Map(listaAnt.map((item) => [item.codigo, item]));
  const mapAtu = new Map(listaAtu.map((item) => [item.codigo, item]));

  const incluidos: string[] = [];
  const encerrados: string[] = [];
  const alterados: ItemAlteradoDiff[] = [];

  for (const [codigo, itemAtu] of mapAtu.entries()) {
    const itemAnt = mapAnt.get(codigo);
    if (!itemAnt) {
      incluidos.push(codigo);
      continue;
    }
    const camposAlterados = compararCampos(
      itemAnt as unknown as Record<string, unknown>,
      itemAtu as unknown as Record<string, unknown>,
      ['cst', 'descricao', 'tipoTratamento', 'reducao', 'df', 'up']
    );
    if (camposAlterados.length > 0) {
      alterados.push({
        codigo,
        camposAlterados,
        anterior: itemAnt as unknown as Record<string, unknown>,
        atual: itemAtu as unknown as Record<string, unknown>,
      });
    }
  }

  for (const codigo of mapAnt.keys()) {
    if (!mapAtu.has(codigo)) {
      encerrados.push(codigo);
    }
  }

  incluidos.sort();
  encerrados.sort();
  alterados.sort((a, b) => a.codigo.localeCompare(b.codigo));

  return {
    tipoFonte: 'CCLASSTRIB_RFB',
    versaoAnterior: opts?.versaoAnterior ?? null,
    versaoNova: opts?.versaoNova ?? null,
    hashAnterior: sha256PuroHex(JSON.stringify(listaAnt)),
    hashNovo: sha256PuroHex(JSON.stringify(listaAtu)),
    incluidos,
    alterados,
    encerrados,
    totalMudancas: incluidos.length + alterados.length + encerrados.length,
    geradoEmIso: opts?.geradoEmIso || new Date().toISOString(),
  };
}

/**
 * Calcula diff estruturado entre duas versões da tabela NCM Siscomex (ncm.json).
 */
export function calcularDiffTabelaNcm(
  anterior: unknown,
  atual: unknown,
  opts?: { versaoAnterior?: string; versaoNova?: string; geradoEmIso?: string }
): ResultadoDiffFonte {
  const listaAnt = extrairListaNcm(anterior);
  const listaAtu = extrairListaNcm(atual);
  const mapAnt = new Map(listaAnt.map((item) => [item.codigo, item]));
  const mapAtu = new Map(listaAtu.map((item) => [item.codigo, item]));

  const incluidos: string[] = [];
  const encerrados: string[] = [];
  const alterados: ItemAlteradoDiff[] = [];

  for (const [codigo, itemAtu] of mapAtu.entries()) {
    const itemAnt = mapAnt.get(codigo);
    if (!itemAnt) {
      incluidos.push(codigo);
      continue;
    }
    const camposAlterados = compararCampos(
      itemAnt as unknown as Record<string, unknown>,
      itemAtu as unknown as Record<string, unknown>,
      ['desc', 'ipi', 'ipi_nt', 'ii', 'is']
    );
    if (camposAlterados.length > 0) {
      alterados.push({
        codigo,
        camposAlterados,
        anterior: itemAnt as unknown as Record<string, unknown>,
        atual: itemAtu as unknown as Record<string, unknown>,
      });
    }
  }

  for (const codigo of mapAnt.keys()) {
    if (!mapAtu.has(codigo)) {
      encerrados.push(codigo);
    }
  }

  incluidos.sort();
  encerrados.sort();
  alterados.sort((a, b) => a.codigo.localeCompare(b.codigo));

  return {
    tipoFonte: 'NCM_SISCOMEX',
    versaoAnterior: opts?.versaoAnterior ?? null,
    versaoNova: opts?.versaoNova ?? null,
    hashAnterior: sha256PuroHex(JSON.stringify(listaAnt)),
    hashNovo: sha256PuroHex(JSON.stringify(listaAtu)),
    incluidos,
    alterados,
    encerrados,
    totalMudancas: incluidos.length + alterados.length + encerrados.length,
    geradoEmIso: opts?.geradoEmIso || new Date().toISOString(),
  };
}

/**
 * Cruza o diff de fontes oficiais com as decisões ativas para identificar quais exigem replay.
 */
export function identificarDecisoesImpactadasPorDiff(
  decisoes: DecisaoAuditavelParaDiff[],
  diff: ResultadoDiffFonte
): ResultadoImpactoDiffDecisoes {
  const ativas = (Array.isArray(decisoes) ? decisoes : []).filter((d) => !d.systemTo);
  if (diff.totalMudancas === 0 || ativas.length === 0) {
    return {
      decisoesImpactadas: [],
      totalAvaliadas: ativas.length,
      totalImpactadas: 0,
    };
  }

  const encerradosSet = new Set(diff.encerrados);
  const alteradosSet = new Set(diff.alterados.map((a) => a.codigo));
  const incluidosSet = new Set(diff.incluidos);
  const cstsIncluidos = new Set(diff.incluidos.map((c) => c.slice(0, 3)));

  const decisoesImpactadas: DecisaoImpactadaPorDiff[] = [];

  for (const dec of ativas) {
    const codigosAfetados = new Set<string>();
    let tipoImpacto: DecisaoImpactadaPorDiff['tipoImpacto'] | null = null;
    const motivos: string[] = [];

    if (diff.tipoFonte === 'NCM_SISCOMEX') {
      const ncmRaw = dec.ncm ?? dec.contexto?.ncm ?? '';
      const ncm8 = String(ncmRaw).replace(/\D/g, '').slice(0, 8);
      if (ncm8.length === 8) {
        if (encerradosSet.has(ncm8)) {
          codigosAfetados.add(ncm8);
          tipoImpacto = 'ENCERRADO';
          motivos.push(`NCM ${ncm8} encerrada na tabela Siscomex.`);
        } else if (alteradosSet.has(ncm8)) {
          codigosAfetados.add(ncm8);
          tipoImpacto = 'ALTERADO';
          motivos.push(`NCM ${ncm8} teve atributos/tributação alterados.`);
        } else if (incluidosSet.has(ncm8)) {
          codigosAfetados.add(ncm8);
          tipoImpacto = 'INCLUIDO_CORRELATO';
          motivos.push(`NCM ${ncm8} foi recém-incluída no snapshot.`);
        }
      }
    } else {
      const codPrincipal = String(dec.cClassTrib ?? dec.cclasstrib ?? '')
        .replace(/\D/g, '')
        .slice(0, 6);
      const candidatosCod = (dec.candidatos || [])
        .map((c) => String(c.cClassTrib ?? c.cclasstrib ?? '').replace(/\D/g, '').slice(0, 6))
        .filter((c) => c.length === 6);

      const todosCodigos = new Set([
        ...(codPrincipal.length === 6 ? [codPrincipal] : []),
        ...candidatosCod,
      ]);

      for (const cod of todosCodigos) {
        if (encerradosSet.has(cod)) {
          codigosAfetados.add(cod);
          tipoImpacto = 'ENCERRADO';
          motivos.push(`cClassTrib ${cod} foi encerrado na atualização da fonte oficial.`);
        } else if (alteradosSet.has(cod)) {
          codigosAfetados.add(cod);
          if (tipoImpacto !== 'ENCERRADO') tipoImpacto = 'ALTERADO';
          motivos.push(`cClassTrib ${cod} sofreu alteração de definição ou vigência.`);
        } else if (incluidosSet.has(cod)) {
          codigosAfetados.add(cod);
          if (!tipoImpacto) tipoImpacto = 'INCLUIDO_CORRELATO';
          motivos.push(`cClassTrib ${cod} foi incluído na atualização oficial.`);
        }
      }

      if (
        !tipoImpacto &&
        (dec.status === 'CONDICIONADA' || dec.status === 'REVISAO') &&
        dec.cst &&
        cstsIncluidos.has(String(dec.cst).replace(/\D/g, '').slice(0, 3))
      ) {
        const cst3 = String(dec.cst).replace(/\D/g, '').slice(0, 3);
        const codsRelacionados = diff.incluidos.filter((c) => c.startsWith(cst3));
        for (const c of codsRelacionados) codigosAfetados.add(c);
        tipoImpacto = 'INCLUIDO_CORRELATO';
        motivos.push(
          `Decisão pendente (${dec.status}) no CST ${cst3} com novos cClassTrib incluídos (${codsRelacionados.join(', ')}).`
        );
      }
    }

    if (tipoImpacto && codigosAfetados.size > 0) {
      decisoesImpactadas.push({
        decisaoId: dec.id,
        produtoChave: dec.produtoChave || dec.id,
        motivo: motivos.join(' '),
        codigosAfetados: [...codigosAfetados].sort(),
        tipoImpacto,
      });
    }
  }

  return {
    decisoesImpactadas,
    totalAvaliadas: ativas.length,
    totalImpactadas: decisoesImpactadas.length,
  };
}
