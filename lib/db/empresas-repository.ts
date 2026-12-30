/**
 * Repositório Dual-Mode de Empresas e Perfis Tributários Bitemporais
 * Analista Fiscal Portela Contabilidade
 */

import { randomUUID } from 'node:crypto';
import {
  getDbPool,
  isDatabaseAccessible,
  isDatabaseConfigured,
  markDatabaseOffline,
  readEmpresasStoreJson,
  writeEmpresasStoreJsonAtomic,
  type ModoPersistenciaAtivo,
} from './client';
import {
  Empresa,
  PerfilTributario,
  EmpresaInput,
  PerfilTributarioInput,
  RegimeTributario,
  validarSobreposicaoVigencias,
  resolverPerfilVigenteNaData,
  sanitizarCnpj,
} from '../fiscal/perfil-tributario';

export const ESCRITORIO_PADRAO_ID = '00000000-0000-4000-8000-000000000001';

export interface EmpresasRepository {
  listar(escritorioId?: string): Promise<Empresa[]>;
  buscarPorId(id: string): Promise<Empresa | null>;
  buscarPorCnpj(cnpj: string): Promise<Empresa | null>;
  criar(input: EmpresaInput): Promise<Empresa>;
  atualizar(id: string, dados: Partial<EmpresaInput>): Promise<Empresa | null>;
  excluir(id: string): Promise<boolean>;
  adicionarPerfil(empresaId: string, input: PerfilTributarioInput): Promise<PerfilTributario>;
  listarPerfis(empresaId: string): Promise<PerfilTributario[]>;
  buscarPerfilVigente(empresaId: string, dataISO: string): Promise<PerfilTributario | null>;
}

// ============================================================================
// IMPLEMENTAÇÃO POSTGRESQL 17
// ============================================================================

function derivarCrtPorRegimeFederal(regime?: string | null): number {
  switch (String(regime || '').toUpperCase()) {
    case 'MEI':
      return 4;
    case 'SIMPLES_EXCESSO_SUBLIMITE':
    case 'SN_SUBLIMITE':
      return 2;
    case 'SIMPLES_NACIONAL':
    case 'SIMPLES_HIBRIDO':
      return 1;
    default:
      return 3;
  }
}

export class PostgresEmpresasRepository implements EmpresasRepository {
  async listar(escritorioId: string = ESCRITORIO_PADRAO_ID): Promise<Empresa[]> {
    const pool = getDbPool();
    if (!pool) throw new Error('Pool PostgreSQL não configurado');

    const res = await pool.query(
      `SELECT id, escritorio_id, cnpj, razao_social, nome_fantasia,
              ie, uf, codigo_municipio_ibge, ativo, metadata,
              criado_em, atualizado_em
       FROM empresas
       WHERE escritorio_id = $1
       ORDER BY razao_social ASC`,
      [escritorioId]
    );

    return res.rows.map(mapRowToEmpresa);
  }

  async buscarPorId(id: string): Promise<Empresa | null> {
    const pool = getDbPool();
    if (!pool) throw new Error('Pool PostgreSQL não configurado');

    const res = await pool.query(
      `SELECT id, escritorio_id, cnpj, razao_social, nome_fantasia,
              ie, uf, codigo_municipio_ibge, ativo, metadata,
              criado_em, atualizado_em
       FROM empresas
       WHERE id = $1`,
      [id]
    );

    if (res.rows.length === 0) return null;
    const empresa = mapRowToEmpresa(res.rows[0]);
    empresa.perfis = await this.listarPerfis(empresa.id);
    return empresa;
  }

  async buscarPorCnpj(cnpj: string): Promise<Empresa | null> {
    const pool = getDbPool();
    if (!pool) throw new Error('Pool PostgreSQL não configurado');

    const cleanCnpj = sanitizarCnpj(cnpj);
    const res = await pool.query(
      `SELECT id, escritorio_id, cnpj, razao_social, nome_fantasia,
              ie, uf, codigo_municipio_ibge, ativo, metadata,
              criado_em, atualizado_em
       FROM empresas
       WHERE cnpj = $1`,
      [cleanCnpj]
    );

    if (res.rows.length === 0) return null;
    const empresa = mapRowToEmpresa(res.rows[0]);
    empresa.perfis = await this.listarPerfis(empresa.id);
    return empresa;
  }

  async criar(input: EmpresaInput): Promise<Empresa> {
    const pool = getDbPool();
    if (!pool) throw new Error('Pool PostgreSQL não configurado');

    const escritorioId = input.escritorioId || ESCRITORIO_PADRAO_ID;
    const cleanCnpj = sanitizarCnpj(input.cnpj);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const res = await client.query(
        `INSERT INTO empresas (
           escritorio_id, cnpj, razao_social, nome_fantasia, ie,
           uf, codigo_municipio_ibge, ativo, metadata
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id, escritorio_id, cnpj, razao_social, nome_fantasia,
                   ie, uf, codigo_municipio_ibge, ativo, metadata,
                   criado_em, atualizado_em`,
        [
          escritorioId,
          cleanCnpj,
          input.razaoSocial,
          input.nomeFantasia || null,
          input.inscricaoEstadual || null,
          input.uf || 'PR',
          input.municipioIbge || null,
          input.ativo !== false,
          JSON.stringify(input.metadata || {}),
        ]
      );

      const novaEmpresa = mapRowToEmpresa(res.rows[0]);

      if (input.perfilInicial) {
        const crtInit = derivarCrtPorRegimeFederal(input.perfilInicial.regimeTributario);
        const pRes = await client.query(
          `INSERT INTO perfis_tributarios (
             empresa_id, escritorio_id, regime_federal, crt, vigencia_inicio, vigencia_fim,
             aliquotas_efetivas_json, opcao_simples_hibrido, beneficios_parana,
             reforma_tributaria, observacoes
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
           RETURNING id, empresa_id, escritorio_id, regime_federal, crt, vigencia_inicio, vigencia_fim,
                     aliquotas_efetivas_json, opcao_simples_hibrido, beneficios_parana,
                     reforma_tributaria, observacoes, criado_em, atualizado_em`,
          [
            novaEmpresa.id,
            escritorioId,
            input.perfilInicial.regimeTributario,
            crtInit,
            input.perfilInicial.vigenciaInicio,
            input.perfilInicial.vigenciaFim || null,
            JSON.stringify(input.perfilInicial.aliquotasEfetivas || {}),
            Boolean(input.perfilInicial.simplesOptanteHibrido2027),
            JSON.stringify(input.perfilInicial.beneficiosParana || {}),
            JSON.stringify(input.perfilInicial.reformaTributaria || {}),
            input.perfilInicial.observacoes || null,
          ]
        );
        novaEmpresa.perfis = [mapRowToPerfil(pRes.rows[0])];
      } else {
        novaEmpresa.perfis = [];
      }

      await client.query('COMMIT');
      return novaEmpresa;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async atualizar(id: string, dados: Partial<EmpresaInput>): Promise<Empresa | null> {
    const pool = getDbPool();
    if (!pool) throw new Error('Pool PostgreSQL não configurado');

    const empresaExistente = await this.buscarPorId(id);
    if (!empresaExistente) return null;

    const metaPatch =
      dados.metadata !== undefined ||
      dados.municipio !== undefined ||
      dados.feriadosMunicipais !== undefined ||
      dados.regimePadrao !== undefined
        ? {
            ...(dados.metadata || {}),
            ...(dados.municipio !== undefined ? { municipio: dados.municipio } : {}),
            ...(dados.feriadosMunicipais !== undefined ? { feriadosMunicipais: dados.feriadosMunicipais } : {}),
            ...(dados.regimePadrao !== undefined ? { regimePadrao: dados.regimePadrao } : {}),
          }
        : null;

    const res = await pool.query(
      `UPDATE empresas
       SET razao_social = COALESCE($2, razao_social),
           nome_fantasia = CASE WHEN $9::boolean THEN $3 ELSE nome_fantasia END,
           ie = CASE WHEN $10::boolean THEN $4 ELSE ie END,
           uf = COALESCE($5, uf),
           codigo_municipio_ibge = COALESCE($6, codigo_municipio_ibge),
           ativo = COALESCE($7, ativo),
           metadata = CASE WHEN $8::jsonb IS NULL THEN metadata ELSE COALESCE(metadata, '{}'::jsonb) || $8::jsonb END,
           atualizado_em = now()
       WHERE id = $1
       RETURNING id, escritorio_id, cnpj, razao_social, nome_fantasia,
                 ie, uf, codigo_municipio_ibge, ativo, metadata,
                 criado_em, atualizado_em`,
      [
        id,
        dados.razaoSocial || null,
        dados.nomeFantasia !== undefined ? (dados.nomeFantasia || null) : null,
        dados.inscricaoEstadual !== undefined ? (dados.inscricaoEstadual || null) : null,
        dados.uf || null,
        dados.municipioIbge || null,
        dados.ativo !== undefined ? dados.ativo : null,
        metaPatch ? JSON.stringify(metaPatch) : null,
        dados.nomeFantasia !== undefined,
        dados.inscricaoEstadual !== undefined,
      ]
    );

    const empresa = mapRowToEmpresa(res.rows[0]);
    empresa.perfis = await this.listarPerfis(empresa.id);
    return empresa;
  }

  async excluir(id: string): Promise<boolean> {
    const pool = getDbPool();
    if (!pool) throw new Error('Pool PostgreSQL não configurado');
    const res = await pool.query('DELETE FROM empresas WHERE id = $1', [id]);
    return (res.rowCount ?? 0) > 0;
  }

  async adicionarPerfil(empresaId: string, input: PerfilTributarioInput): Promise<PerfilTributario> {
    const pool = getDbPool();
    if (!pool) throw new Error('Pool PostgreSQL não configurado');

    const empresa = await this.buscarPorId(empresaId);
    if (!empresa) throw new Error(`Empresa ${empresaId} não encontrada`);

    const perfisExistentes = await this.listarPerfis(empresaId);
    const validacao = validarSobreposicaoVigencias(
      perfisExistentes,
      input,
      Boolean(input.encerrarAnteriorAutomaticamente)
    );

    if (!validacao.valido) {
      throw new Error(validacao.erro || 'Conflito de sobreposição temporal de vigência.');
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // Se perfis foram ajustados (ex: encerramento do anterior), aplica updates
      if (validacao.perfisAjustados) {
        for (const p of validacao.perfisAjustados) {
          const original = perfisExistentes.find(orig => orig.id === p.id);
          if (original && original.vigenciaFim !== p.vigenciaFim) {
            await client.query(
              'UPDATE perfis_tributarios SET vigencia_fim = $1, atualizado_em = now() WHERE id = $2',
              [p.vigenciaFim, p.id]
            );
          }
        }
      }

      const crtVal = derivarCrtPorRegimeFederal(input.regimeTributario);
      const res = await client.query(
        `INSERT INTO perfis_tributarios (
           empresa_id, escritorio_id, regime_federal, crt, vigencia_inicio, vigencia_fim,
           aliquotas_efetivas_json, opcao_simples_hibrido, beneficios_parana,
           reforma_tributaria, observacoes
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         RETURNING id, empresa_id, escritorio_id, regime_federal, crt, vigencia_inicio, vigencia_fim,
                   aliquotas_efetivas_json, opcao_simples_hibrido, beneficios_parana,
                   reforma_tributaria, observacoes, criado_em, atualizado_em`,
        [
          empresaId,
          empresa.escritorioId,
          input.regimeTributario,
          crtVal,
          input.vigenciaInicio,
          input.vigenciaFim || null,
          JSON.stringify(input.aliquotasEfetivas || {}),
          Boolean(input.simplesOptanteHibrido2027),
          JSON.stringify(input.beneficiosParana || {}),
          JSON.stringify(input.reformaTributaria || {}),
          input.observacoes || null,
        ]
      );

      await client.query('COMMIT');
      return mapRowToPerfil(res.rows[0]);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async listarPerfis(empresaId: string): Promise<PerfilTributario[]> {
    const pool = getDbPool();
    if (!pool) throw new Error('Pool PostgreSQL não configurado');

    const res = await pool.query(
      `SELECT id, empresa_id, escritorio_id, regime_federal, crt, vigencia_inicio, vigencia_fim,
              aliquotas_efetivas_json, opcao_simples_hibrido, beneficios_parana,
              reforma_tributaria, observacoes, criado_em, atualizado_em
       FROM perfis_tributarios
       WHERE empresa_id = $1
       ORDER BY vigencia_inicio DESC`,
      [empresaId]
    );

    return res.rows.map(mapRowToPerfil);
  }

  async buscarPerfilVigente(empresaId: string, dataISO: string): Promise<PerfilTributario | null> {
    const perfis = await this.listarPerfis(empresaId);
    return resolverPerfilVigenteNaData(perfis, dataISO);
  }
}

// ============================================================================
// IMPLEMENTAÇÃO IN-MEMORY (FALLBACK PARA DEV, CI OU TESTES SEM POSTGRES)
// ============================================================================

export class InMemoryEmpresasRepository implements EmpresasRepository {
  private empresas: Map<string, Empresa> = new Map();
  private perfis: Map<string, PerfilTributario[]> = new Map();

  async listar(escritorioId: string = ESCRITORIO_PADRAO_ID): Promise<Empresa[]> {
    const lista: Empresa[] = [];
    for (const emp of this.empresas.values()) {
      if (!escritorioId || emp.escritorioId === escritorioId) {
        lista.push({ ...emp, perfis: this.perfis.get(emp.id) || [] });
      }
    }
    return lista.sort((a, b) => a.razaoSocial.localeCompare(b.razaoSocial));
  }

  async buscarPorId(id: string): Promise<Empresa | null> {
    const emp = this.empresas.get(id);
    if (!emp) return null;
    return { ...emp, perfis: this.perfis.get(id) || [] };
  }

  async buscarPorCnpj(cnpj: string): Promise<Empresa | null> {
    const clean = sanitizarCnpj(cnpj);
    for (const emp of this.empresas.values()) {
      if (emp.cnpj === clean) {
        return { ...emp, perfis: this.perfis.get(emp.id) || [] };
      }
    }
    return null;
  }

  async criar(input: EmpresaInput): Promise<Empresa> {
    const cleanCnpj = sanitizarCnpj(input.cnpj);
    const existente = await this.buscarPorCnpj(cleanCnpj);
    if (existente) {
      throw new Error(`CNPJ ${cleanCnpj} já cadastrado para a empresa ${existente.razaoSocial}`);
    }

    const agora = new Date().toISOString();
    const id = randomUUID();
    const empresa: Empresa = {
      id,
      escritorioId: input.escritorioId || ESCRITORIO_PADRAO_ID,
      cnpj: cleanCnpj,
      razaoSocial: input.razaoSocial,
      nomeFantasia: input.nomeFantasia || null,
      inscricaoEstadual: input.inscricaoEstadual || null,
      uf: input.uf || 'PR',
      municipioIbge: input.municipioIbge || null,
      ativo: input.ativo !== false,
      metadata: input.metadata || null,
      criadoEm: agora,
      atualizadoEm: agora,
      perfis: [],
    };

    this.empresas.set(id, empresa);
    this.perfis.set(id, []);

    if (input.perfilInicial) {
      const p = await this.adicionarPerfil(id, input.perfilInicial);
      empresa.perfis = [p];
    }

    return empresa;
  }

  async atualizar(id: string, dados: Partial<EmpresaInput>): Promise<Empresa | null> {
    const emp = this.empresas.get(id);
    if (!emp) return null;

    const agora = new Date().toISOString();
    if (dados.razaoSocial !== undefined) emp.razaoSocial = dados.razaoSocial;
    if (dados.nomeFantasia !== undefined) emp.nomeFantasia = dados.nomeFantasia;
    if (dados.inscricaoEstadual !== undefined) emp.inscricaoEstadual = dados.inscricaoEstadual;
    if (dados.uf !== undefined) emp.uf = dados.uf;
    if (dados.municipio !== undefined) emp.municipio = dados.municipio;
    if (dados.municipioIbge !== undefined) emp.municipioIbge = dados.municipioIbge;
    if (dados.feriadosMunicipais !== undefined) emp.feriadosMunicipais = dados.feriadosMunicipais;
    if (dados.regimePadrao !== undefined) emp.regimePadrao = dados.regimePadrao;
    if (dados.ativo !== undefined) emp.ativo = dados.ativo;
    if (dados.metadata !== undefined) emp.metadata = { ...(emp.metadata || {}), ...dados.metadata };
    emp.atualizadoEm = agora;

    this.empresas.set(id, emp);
    return { ...emp, perfis: this.perfis.get(id) || [] };
  }

  async excluir(id: string): Promise<boolean> {
    const existed = this.empresas.delete(id);
    this.perfis.delete(id);
    return existed;
  }

  async adicionarPerfil(empresaId: string, input: PerfilTributarioInput): Promise<PerfilTributario> {
    const emp = this.empresas.get(empresaId);
    if (!emp) throw new Error(`Empresa ${empresaId} não encontrada`);

    const lista = this.perfis.get(empresaId) || [];
    const validacao = validarSobreposicaoVigencias(
      lista,
      input,
      Boolean(input.encerrarAnteriorAutomaticamente)
    );

    if (!validacao.valido) {
      throw new Error(validacao.erro || 'Conflito de sobreposição temporal de vigência.');
    }

    if (validacao.perfisAjustados) {
      this.perfis.set(empresaId, validacao.perfisAjustados);
    }

    const agora = new Date().toISOString();
    const novoPerfil: PerfilTributario = {
      id: randomUUID(),
      empresaId,
      escritorioId: emp.escritorioId,
      regimeTributario: input.regimeTributario,
      vigenciaInicio: input.vigenciaInicio,
      vigenciaFim: input.vigenciaFim || null,
      aliquotasEfetivas: input.aliquotasEfetivas || {},
      simplesOptanteHibrido2027: Boolean(input.simplesOptanteHibrido2027),
      beneficiosParana: input.beneficiosParana || {
        diferimentoParcialArt28: true,
        optanteRotSt: false,
        reducoesBcAtivas: [],
      },
      reformaTributaria: input.reformaTributaria || {
        optanteSplitPayment2026: false,
        creditoPresumidoIbsCbs: false,
      },
      observacoes: input.observacoes,
      criadoEm: agora,
      atualizadoEm: agora,
    };

    const atualizados = this.perfis.get(empresaId) || [];
    atualizados.push(novoPerfil);
    atualizados.sort((a, b) => b.vigenciaInicio.localeCompare(a.vigenciaInicio));
    this.perfis.set(empresaId, atualizados);

    return novoPerfil;
  }

  async listarPerfis(empresaId: string): Promise<PerfilTributario[]> {
    return [...(this.perfis.get(empresaId) || [])];
  }

  async buscarPerfilVigente(empresaId: string, dataISO: string): Promise<PerfilTributario | null> {
    const perfis = await this.listarPerfis(empresaId);
    return resolverPerfilVigenteNaData(perfis, dataISO);
  }

  limparParaTestes(): void {
    this.empresas.clear();
    this.perfis.clear();
  }
}

// ============================================================================
// IMPLEMENTAÇÃO EM ARQUIVO JSON ATÔMICO (MODO NATIVO WINDOWS SEM DOCKER)
// ============================================================================

export class JsonFileEmpresasRepository implements EmpresasRepository {
  private readonly storePath?: string;
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(storePath?: string) {
    this.storePath = storePath;
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.writeQueue.then(fn, fn);
    this.writeQueue = next.catch(() => undefined);
    return next;
  }

  private async carregarEstado(): Promise<{
    empresas: Empresa[];
    perfis: Record<string, PerfilTributario[]>;
  }> {
    const data = await readEmpresasStoreJson<Empresa, PerfilTributario>(this.storePath);
    return {
      empresas: Array.isArray(data.empresas) ? data.empresas : [],
      perfis: data.perfis && typeof data.perfis === 'object' ? data.perfis : {},
    };
  }

  private async persistirEstado(
    empresas: Empresa[],
    perfis: Record<string, PerfilTributario[]>
  ): Promise<void> {
    await writeEmpresasStoreJsonAtomic<Empresa, PerfilTributario>(
      {
        version: 1,
        updatedAt: new Date().toISOString(),
        empresas,
        perfis,
      },
      this.storePath
    );
  }

  async listar(escritorioId: string = ESCRITORIO_PADRAO_ID): Promise<Empresa[]> {
    const { empresas, perfis } = await this.carregarEstado();
    return empresas
      .filter((emp) => !escritorioId || emp.escritorioId === escritorioId)
      .map((emp) => ({ ...emp, perfis: perfis[emp.id] || [] }))
      .sort((a, b) => a.razaoSocial.localeCompare(b.razaoSocial));
  }

  async buscarPorId(id: string): Promise<Empresa | null> {
    const { empresas, perfis } = await this.carregarEstado();
    const emp = empresas.find((e) => e.id === id);
    if (!emp) return null;
    return { ...emp, perfis: perfis[emp.id] || [] };
  }

  async buscarPorCnpj(cnpj: string): Promise<Empresa | null> {
    const clean = sanitizarCnpj(cnpj);
    const { empresas, perfis } = await this.carregarEstado();
    const emp = empresas.find((e) => sanitizarCnpj(e.cnpj) === clean);
    if (!emp) return null;
    return { ...emp, perfis: perfis[emp.id] || [] };
  }

  async criar(input: EmpresaInput): Promise<Empresa> {
    return this.enqueue(async () => {
      const { empresas, perfis } = await this.carregarEstado();
      const cleanCnpj = sanitizarCnpj(input.cnpj);
      const existente = empresas.find((e) => sanitizarCnpj(e.cnpj) === cleanCnpj);
      if (existente) {
        throw new Error(`CNPJ ${cleanCnpj} já cadastrado para a empresa ${existente.razaoSocial}`);
      }

      const agora = new Date().toISOString();
      const id = randomUUID();
      const empresa: Empresa = {
        id,
        escritorioId: input.escritorioId || ESCRITORIO_PADRAO_ID,
        cnpj: cleanCnpj,
        razaoSocial: input.razaoSocial,
        nomeFantasia: input.nomeFantasia || null,
        inscricaoEstadual: input.inscricaoEstadual || null,
        uf: input.uf || 'PR',
        municipioIbge: input.municipioIbge || null,
        ativo: input.ativo !== false,
        metadata: input.metadata || null,
        criadoEm: agora,
        atualizadoEm: agora,
        perfis: [],
      };

      const perfisLista: PerfilTributario[] = [];
      if (input.perfilInicial) {
        const pInput = input.perfilInicial;
        const novoPerfil: PerfilTributario = {
          id: randomUUID(),
          empresaId: id,
          escritorioId: empresa.escritorioId,
          regimeTributario: pInput.regimeTributario,
          vigenciaInicio: pInput.vigenciaInicio,
          vigenciaFim: pInput.vigenciaFim || null,
          aliquotasEfetivas: pInput.aliquotasEfetivas || {},
          simplesOptanteHibrido2027: Boolean(pInput.simplesOptanteHibrido2027),
          beneficiosParana: pInput.beneficiosParana || {
            diferimentoParcialArt28: true,
            optanteRotSt: false,
            reducoesBcAtivas: [],
          },
          reformaTributaria: pInput.reformaTributaria || {
            optanteSplitPayment2026: false,
            creditoPresumidoIbsCbs: false,
          },
          observacoes: pInput.observacoes,
          criadoEm: agora,
          atualizadoEm: agora,
        };
        perfisLista.push(novoPerfil);
      }

      empresas.push({ ...empresa, perfis: undefined });
      perfis[id] = perfisLista;
      await this.persistirEstado(empresas, perfis);

      return { ...empresa, perfis: perfisLista };
    });
  }

  async atualizar(id: string, dados: Partial<EmpresaInput>): Promise<Empresa | null> {
    return this.enqueue(async () => {
      const { empresas, perfis } = await this.carregarEstado();
      const idx = empresas.findIndex((e) => e.id === id);
      if (idx < 0) return null;

      const emp = { ...empresas[idx] };
      const agora = new Date().toISOString();
      if (dados.razaoSocial !== undefined) emp.razaoSocial = dados.razaoSocial;
      if (dados.nomeFantasia !== undefined) emp.nomeFantasia = dados.nomeFantasia;
      if (dados.inscricaoEstadual !== undefined) emp.inscricaoEstadual = dados.inscricaoEstadual;
      if (dados.uf !== undefined) emp.uf = dados.uf;
      if (dados.municipio !== undefined) emp.municipio = dados.municipio;
      if (dados.municipioIbge !== undefined) emp.municipioIbge = dados.municipioIbge;
      if (dados.feriadosMunicipais !== undefined) emp.feriadosMunicipais = dados.feriadosMunicipais;
      if (dados.regimePadrao !== undefined) emp.regimePadrao = dados.regimePadrao;
      if (dados.ativo !== undefined) emp.ativo = dados.ativo;
      if (dados.metadata !== undefined) emp.metadata = { ...(emp.metadata || {}), ...dados.metadata };
      emp.atualizadoEm = agora;

      empresas[idx] = emp;
      await this.persistirEstado(empresas, perfis);
      return { ...emp, perfis: perfis[id] || [] };
    });
  }

  async excluir(id: string): Promise<boolean> {
    return this.enqueue(async () => {
      const { empresas, perfis } = await this.carregarEstado();
      const idx = empresas.findIndex((e) => e.id === id);
      if (idx < 0) return false;
      empresas.splice(idx, 1);
      delete perfis[id];
      await this.persistirEstado(empresas, perfis);
      return true;
    });
  }

  async adicionarPerfil(empresaId: string, input: PerfilTributarioInput): Promise<PerfilTributario> {
    return this.enqueue(async () => {
      const { empresas, perfis } = await this.carregarEstado();
      const emp = empresas.find((e) => e.id === empresaId);
      if (!emp) throw new Error(`Empresa ${empresaId} não encontrada`);

      const lista = perfis[empresaId] || [];
      const validacao = validarSobreposicaoVigencias(
        lista,
        input,
        Boolean(input.encerrarAnteriorAutomaticamente)
      );

      if (!validacao.valido) {
        throw new Error(validacao.erro || 'Conflito de sobreposição temporal de vigência.');
      }

      const atualizados = validacao.perfisAjustados ? [...validacao.perfisAjustados] : [...lista];
      const agora = new Date().toISOString();
      const novoPerfil: PerfilTributario = {
        id: randomUUID(),
        empresaId,
        escritorioId: emp.escritorioId,
        regimeTributario: input.regimeTributario,
        vigenciaInicio: input.vigenciaInicio,
        vigenciaFim: input.vigenciaFim || null,
        aliquotasEfetivas: input.aliquotasEfetivas || {},
        simplesOptanteHibrido2027: Boolean(input.simplesOptanteHibrido2027),
        beneficiosParana: input.beneficiosParana || {
          diferimentoParcialArt28: true,
          optanteRotSt: false,
          reducoesBcAtivas: [],
        },
        reformaTributaria: input.reformaTributaria || {
          optanteSplitPayment2026: false,
          creditoPresumidoIbsCbs: false,
        },
        observacoes: input.observacoes,
        criadoEm: agora,
        atualizadoEm: agora,
      };

      atualizados.push(novoPerfil);
      atualizados.sort((a, b) => b.vigenciaInicio.localeCompare(a.vigenciaInicio));
      perfis[empresaId] = atualizados;

      await this.persistirEstado(empresas, perfis);
      return novoPerfil;
    });
  }

  async listarPerfis(empresaId: string): Promise<PerfilTributario[]> {
    const { perfis } = await this.carregarEstado();
    return [...(perfis[empresaId] || [])];
  }

  async buscarPerfilVigente(empresaId: string, dataISO: string): Promise<PerfilTributario | null> {
    const perfis = await this.listarPerfis(empresaId);
    return resolverPerfilVigenteNaData(perfis, dataISO);
  }
}

// ============================================================================
// WRAPPER DUAL-MODE (PostgreSQL quando acessível + fallback JSON atômico)
// ============================================================================

export interface EstadoPersistenciaDualMode {
  modoPersistenciaAtivo: ModoPersistenciaAtivo;
  fallbackMotivo: string | null;
  fallbackDesdeIso: string | null;
}

export class DualModeEmpresasRepository implements EmpresasRepository {
  public modoPersistenciaAtivo: ModoPersistenciaAtivo = 'POSTGRES';
  public fallbackMotivo: string | null = null;
  public fallbackDesdeIso: string | null = null;

  constructor(
    private readonly pgRepo: EmpresasRepository,
    private readonly jsonRepo: EmpresasRepository
  ) {
    if (!isDatabaseAccessible()) {
      this.modoPersistenciaAtivo = 'JSON_FALLBACK';
      this.fallbackMotivo = 'DATABASE_URL inacessível na inicialização';
      this.fallbackDesdeIso = new Date().toISOString();
    }
  }

  obterEstadoPersistencia(): EstadoPersistenciaDualMode {
    return {
      modoPersistenciaAtivo: this.modoPersistenciaAtivo,
      fallbackMotivo: this.fallbackMotivo,
      fallbackDesdeIso: this.fallbackDesdeIso,
    };
  }

  reconectarPostgres(): void {
    this.modoPersistenciaAtivo = 'POSTGRES';
    this.fallbackMotivo = null;
    this.fallbackDesdeIso = null;
  }

  private ativarFallbackExplicito(motivo: string): void {
    if (this.modoPersistenciaAtivo !== 'JSON_FALLBACK') {
      console.warn(`[DualModeEmpresasRepository] Fallback explícito para JSON ativado: ${motivo}`);
    }
    this.modoPersistenciaAtivo = 'JSON_FALLBACK';
    this.fallbackMotivo = motivo;
    this.fallbackDesdeIso = this.fallbackDesdeIso || new Date().toISOString();
  }

  private async executarComFallback<T>(
    opPg: () => Promise<T>,
    opJson: () => Promise<T>
  ): Promise<T> {
    // Anti-split-brain (A0-11): uma vez degradado para JSON_FALLBACK, mantém leitura e escrita
    // exclusivamente em JSON até reconexão explícita, evitando divergência silenciosa entre PG e JSON.
    if (this.modoPersistenciaAtivo === 'JSON_FALLBACK') {
      return opJson();
    }
    if (!isDatabaseAccessible()) {
      this.ativarFallbackExplicito('PostgreSQL offline/indisponível no pool');
      return opJson();
    }
    try {
      return await opPg();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      const isConnError =
        /ECONNREFUSED|ETIMEDOUT|ENOTFOUND|ECONNRESET|timeout|terminating connection|connect/i.test(msg);
      if (isConnError) {
        markDatabaseOffline();
        this.ativarFallbackExplicito(msg);
        return opJson();
      }
      throw err;
    }
  }

  listar(escritorioId?: string): Promise<Empresa[]> {
    return this.executarComFallback(
      () => this.pgRepo.listar(escritorioId),
      () => this.jsonRepo.listar(escritorioId)
    );
  }

  buscarPorId(id: string): Promise<Empresa | null> {
    return this.executarComFallback(
      () => this.pgRepo.buscarPorId(id),
      () => this.jsonRepo.buscarPorId(id)
    );
  }

  buscarPorCnpj(cnpj: string): Promise<Empresa | null> {
    return this.executarComFallback(
      () => this.pgRepo.buscarPorCnpj(cnpj),
      () => this.jsonRepo.buscarPorCnpj(cnpj)
    );
  }

  criar(input: EmpresaInput): Promise<Empresa> {
    return this.executarComFallback(
      () => this.pgRepo.criar(input),
      () => this.jsonRepo.criar(input)
    );
  }

  atualizar(id: string, dados: Partial<EmpresaInput>): Promise<Empresa | null> {
    return this.executarComFallback(
      () => this.pgRepo.atualizar(id, dados),
      () => this.jsonRepo.atualizar(id, dados)
    );
  }

  excluir(id: string): Promise<boolean> {
    return this.executarComFallback(
      () => this.pgRepo.excluir(id),
      () => this.jsonRepo.excluir(id)
    );
  }

  adicionarPerfil(empresaId: string, input: PerfilTributarioInput): Promise<PerfilTributario> {
    return this.executarComFallback(
      () => this.pgRepo.adicionarPerfil(empresaId, input),
      () => this.jsonRepo.adicionarPerfil(empresaId, input)
    );
  }

  listarPerfis(empresaId: string): Promise<PerfilTributario[]> {
    return this.executarComFallback(
      () => this.pgRepo.listarPerfis(empresaId),
      () => this.jsonRepo.listarPerfis(empresaId)
    );
  }

  buscarPerfilVigente(empresaId: string, dataISO: string): Promise<PerfilTributario | null> {
    return this.executarComFallback(
      () => this.pgRepo.buscarPerfilVigente(empresaId, dataISO),
      () => this.jsonRepo.buscarPerfilVigente(empresaId, dataISO)
    );
  }
}

// ============================================================================
// HELPERS DE MAPEAMENTO SQL
// ============================================================================

function mapRowToEmpresa(row: Record<string, unknown>): Empresa {
  const ieVal = row.ie ?? row.inscricao_estadual;
  const munVal = row.codigo_municipio_ibge ?? row.municipio_ibge;
  const meta = row.metadata
    ? (typeof row.metadata === 'string' ? JSON.parse(row.metadata) : row.metadata) as Record<string, unknown>
    : null;
  const endMeta = (meta?.endereco as Record<string, unknown> | undefined) ?? undefined;
  const municipioHydrated =
    typeof meta?.municipio === 'string'
      ? meta.municipio
      : typeof endMeta?.municipio === 'string'
        ? endMeta.municipio
        : null;
  const feriadosHydrated = Array.isArray(meta?.feriadosMunicipais)
    ? (meta.feriadosMunicipais as string[]).filter((s) => typeof s === 'string')
    : undefined;
  const REGIMES_VALIDOS = new Set<string>([
    'SIMPLES_NACIONAL',
    'SIMPLES_EXCESSO_SUBLIMITE',
    'LUCRO_PRESUMIDO',
    'LUCRO_REAL',
    'MEI',
  ]);
  const regimeHydrated =
    typeof meta?.regimePadrao === 'string' && REGIMES_VALIDOS.has(meta.regimePadrao)
      ? (meta.regimePadrao as RegimeTributario)
      : undefined;
  return {
    id: String(row.id),
    escritorioId: String(row.escritorio_id),
    cnpj: String(row.cnpj),
    razaoSocial: String(row.razao_social),
    nomeFantasia: row.nome_fantasia ? String(row.nome_fantasia) : null,
    inscricaoEstadual: ieVal ? String(ieVal) : null,
    uf: String(row.uf),
    municipioIbge: munVal ? String(munVal) : null,
    ...(municipioHydrated ? { municipio: municipioHydrated } : {}),
    ...(feriadosHydrated ? { feriadosMunicipais: feriadosHydrated } : {}),
    ...(regimeHydrated ? { regimePadrao: regimeHydrated } : {}),
    ativo: Boolean(row.ativo),
    metadata: meta,
    criadoEm: row.criado_em instanceof Date ? row.criado_em.toISOString() : String(row.criado_em),
    atualizadoEm: row.atualizado_em instanceof Date ? row.atualizado_em.toISOString() : String(row.atualizado_em),
  };
}

function mapRowToPerfil(row: Record<string, unknown>): PerfilTributario {
  const aliqRaw = row.aliquotas_efetivas_json ?? row.aliquotas_efetivas;
  const aliquotas = aliqRaw
    ? typeof aliqRaw === 'string'
      ? JSON.parse(aliqRaw)
      : aliqRaw
    : {};
  const beneficios = row.beneficios_parana
    ? typeof row.beneficios_parana === 'string'
      ? JSON.parse(row.beneficios_parana)
      : row.beneficios_parana
    : {};
  const reforma = row.reforma_tributaria
    ? typeof row.reforma_tributaria === 'string'
      ? JSON.parse(row.reforma_tributaria)
      : row.reforma_tributaria
    : {};

  const vInicio = row.vigencia_inicio instanceof Date
    ? row.vigencia_inicio.toISOString().slice(0, 10)
    : String(row.vigencia_inicio).slice(0, 10);
  const vFim = row.vigencia_fim
    ? row.vigencia_fim instanceof Date
      ? row.vigencia_fim.toISOString().slice(0, 10)
      : String(row.vigencia_fim).slice(0, 10)
    : null;
  const atualizadoRaw = row.atualizado_em ?? row.criado_em;

  return {
    id: String(row.id),
    empresaId: String(row.empresa_id),
    escritorioId: String(row.escritorio_id),
    regimeTributario: (row.regime_federal ?? row.regime_tributario) as PerfilTributario['regimeTributario'],
    vigenciaInicio: vInicio,
    vigenciaFim: vFim,
    aliquotasEfetivas: aliquotas,
    simplesOptanteHibrido2027: Boolean(row.opcao_simples_hibrido ?? row.simples_optante_hibrido_2027),
    beneficiosParana: beneficios,
    reformaTributaria: reforma,
    observacoes: row.observacoes ? String(row.observacoes) : undefined,
    criadoEm: row.criado_em instanceof Date ? row.criado_em.toISOString() : String(row.criado_em),
    atualizadoEm: atualizadoRaw instanceof Date ? atualizadoRaw.toISOString() : String(atualizadoRaw),
  };
}

// ============================================================================
// SINGLETON FACTORY
// ============================================================================

let singletonRepo: EmpresasRepository | null = null;
let inMemoryInstance: InMemoryEmpresasRepository | null = null;
let jsonFileInstance: JsonFileEmpresasRepository | null = null;

export function getEmpresasRepository(): EmpresasRepository {
  if (singletonRepo) return singletonRepo;

  if (!jsonFileInstance) {
    jsonFileInstance = new JsonFileEmpresasRepository();
  }

  if (isDatabaseConfigured()) {
    singletonRepo = new DualModeEmpresasRepository(
      new PostgresEmpresasRepository(),
      jsonFileInstance
    );
  } else {
    singletonRepo = jsonFileInstance;
  }

  return singletonRepo;
}

export function resetEmpresasRepositorySingletonForTests(): void {
  singletonRepo = null;
  jsonFileInstance = null;
}

export function getInMemoryEmpresasRepositoryForTests(): InMemoryEmpresasRepository {
  if (!inMemoryInstance) {
    inMemoryInstance = new InMemoryEmpresasRepository();
  }
  return inMemoryInstance;
}
