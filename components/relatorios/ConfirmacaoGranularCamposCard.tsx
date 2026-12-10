'use client';

import React, { useEffect, useId, useMemo, useState } from 'react';
import {
  listarBeneficiosFiscaisAplicaveis,
  refinarOpcoesCClassTrib,
  validarCompatibilidadeCBenef,
  type OrigemStatusSugestaoCClassTrib,
} from '@/lib/fiscal/refino-cclasstrib-beneficios';
import {
  listarOpcoesTributacaoSaida,
  normalizarRegimeSaidaSsot,
} from '@/lib/fiscal/matriz-tributaria-saida';
import {
  obterClassTribOficial,
  validarClassTribOficial,
} from '@/lib/fiscal/reforma-tabela-oficial';
import type {
  ItemDeParaFiscal,
  SugestaoClassificacaoCandidato,
} from '@/lib/types/de-para-fiscal';
import type { DecisaoSaneamentoProduto } from '@/lib/types/persistencia-fiscal';

export interface ParametrosGranularesConfirmados {
  ncmSaida: string;
  cestSelecionado: string;
  cfopSaidaSelecionado: string;
  cstCsosnSaidaSelecionado: string;
  cBenefSelecionado: string;
  cstIpiSelecionado: string;
  cstPisCofinsSelecionado: string;
  cstIbsCbsSelecionado: string;
  cClassTribSelecionado: string;
  justificativaLegal: string;
  aliquotaIcmsBeneficioPct?: number | null;
  fundamentoBeneficioLegal?: string;
}

export interface ConfirmacaoGranularCamposCardProps {
  item: ItemDeParaFiscal;
  regimeTributario: string;
  ufOrigem: string;
  ufDestino: string;
  dataFatoGerador?: string;
  acertoPersistido?: DecisaoSaneamentoProduto | null;
  salvando?: boolean;
  onConfirmarCampos?: (
    item: ItemDeParaFiscal,
    valores: ParametrosGranularesConfirmados
  ) => Promise<void> | void;
  onReverterAcerto?: (item: ItemDeParaFiscal) => Promise<void> | void;
}

const OPCOES_CST_IPI: ReadonlyArray<{ codigo: string; titulo: string }> = [
  { codigo: '53', titulo: '53 — Saída não-tributada (revenda comercial / SN)' },
  { codigo: '50', titulo: '50 — Saída tributada (industrial / equiparado)' },
  { codigo: '51', titulo: '51 — Saída tributada com alíquota zero' },
  { codigo: '52', titulo: '52 — Saída isenta' },
  { codigo: '54', titulo: '54 — Saída imune' },
  { codigo: '55', titulo: '55 — Saída com suspensão' },
  { codigo: '49', titulo: '49 — Outras saídas' },
  { codigo: '99', titulo: '99 — Outras operações' },
];

const OPCOES_CST_PIS_COFINS: ReadonlyArray<{ codigo: string; titulo: string }> = [
  { codigo: '49', titulo: '49 — Outras operações de saída (Simples / MEI padrão)' },
  { codigo: '04', titulo: '04 — Operação tributável monofásica (revenda alíquota zero)' },
  { codigo: '06', titulo: '06 — Operação tributável à alíquota zero (Cesta Básica)' },
  { codigo: '01', titulo: '01 — Operação tributável à alíquota básica (Normal)' },
  { codigo: '08', titulo: '08 — Operação sem incidência da contribuição (Exportação)' },
  { codigo: '07', titulo: '07 — Operação isenta da contribuição' },
  { codigo: '09', titulo: '09 — Operação com suspensão da contribuição' },
  { codigo: '99', titulo: '99 — Outras operações' },
];

const ROTULO_STATUS_CHIP: Record<OrigemStatusSugestaoCClassTrib, string> = {
  AUTO: 'AUTO',
  CONDICIONADA: 'CONDICIONADA',
  REVISAO: 'REVISÃO',
  REGULAR_EXPLICITA: 'REGULAR',
};

function limparDigitos(val?: string | null): string {
  return String(val ?? '').replace(/\D/g, '');
}

function obterCampoComp(item: ItemDeParaFiscal, campoNome: string): string {
  return (item.camposComparativos.find((c) => c.campo === campoNome)?.valorRecomendado || '').trim();
}

function formatarDataBr(iso?: string | null): string {
  const match = String(iso || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : 'hoje';
}

export default function ConfirmacaoGranularCamposCard({
  item,
  regimeTributario,
  ufOrigem,
  ufDestino,
  dataFatoGerador,
  acertoPersistido = null,
  salvando = false,
  onConfirmarCampos,
  onReverterAcerto,
}: ConfirmacaoGranularCamposCardProps) {
  // Todos os hooks no topo absoluto (scripts/hookcheck.mjs)
  const baseId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const cfopSelectId = `${baseId}-granular-cfop`;
  const icmsSelectId = `${baseId}-granular-icms`;
  const cbenefSelectId = `${baseId}-granular-cbenef`;
  const ipiSelectId = `${baseId}-granular-ipi`;
  const pisSelectId = `${baseId}-granular-piscofins`;
  const classTribSelectId = `${baseId}-granular-cclasstrib`;
  const buscaClassTribId = `${baseId}-granular-busca-cclasstrib`;

  const ufOrigNorm = String(ufOrigem || 'PR').trim().toUpperCase().slice(0, 2) || 'PR';
  const ufDestNorm = String(ufDestino || ufOrigNorm).trim().toUpperCase().slice(0, 2) || ufOrigNorm;
  const operacaoTipo = ufOrigNorm === ufDestNorm ? 'interna' : 'interestadual';
  const temStItem = item.aliquotasVigentes.stStatus === 'SUJEITO_ST';
  const regimeInfo = useMemo(
    () => normalizarRegimeSaidaSsot(regimeTributario),
    [regimeTributario]
  );
  const ehSimplesOuMei = regimeInfo === 'SIMPLES_NACIONAL' || regimeInfo === 'MEI';

  const ncmAlvo = useMemo(
    () =>
      limparDigitos(acertoPersistido?.ncmSaneadoSaida) ||
      limparDigitos(item.ncmRecomendado) ||
      limparDigitos(item.ncmAtual),
    [acertoPersistido?.ncmSaneadoSaida, item.ncmRecomendado, item.ncmAtual]
  );

  const cestAlvo = useMemo(() => {
    const cPers = limparDigitos(acertoPersistido?.cestSelecionado);
    if (cPers.length === 7) return cPers;
    const cComp = limparDigitos(obterCampoComp(item, 'CEST'));
    return cComp.length === 7 ? cComp : '';
  }, [acertoPersistido?.cestSelecionado, item]);

  const opcoesSsotInterna = useMemo(
    () =>
      listarOpcoesTributacaoSaida({
        ncm: ncmAlvo,
        descricao: item.descricaoProduto,
        regime: regimeTributario,
        ufOrigem: ufOrigNorm,
        ufDestino: ufOrigNorm,
        operacao: 'interna',
        temSt: temStItem,
      }),
    [ncmAlvo, item.descricaoProduto, regimeTributario, ufOrigNorm, temStItem]
  );

  const opcoesSsotInter = useMemo(
    () =>
      listarOpcoesTributacaoSaida({
        ncm: ncmAlvo,
        descricao: item.descricaoProduto,
        regime: regimeTributario,
        ufOrigem: ufOrigNorm,
        ufDestino: ufDestNorm === ufOrigNorm ? 'SP' : ufDestNorm,
        operacao: 'interestadual',
        temSt: temStItem,
      }),
    [ncmAlvo, item.descricaoProduto, regimeTributario, ufOrigNorm, ufDestNorm, temStItem]
  );

  const cfopInicial = useMemo(() => {
    const ehCfopSaida = (cod: string) => /^[567]\d{3}$/.test(cod);
    const p = limparDigitos(acertoPersistido?.cfopSaidaSelecionado);
    if (ehCfopSaida(p)) return p;
    const comp = limparDigitos(obterCampoComp(item, 'CFOP'));
    if (ehCfopSaida(comp)) return comp;
    return operacaoTipo === 'interna'
      ? opcoesSsotInterna.cfop[0]?.codigo || '5102'
      : opcoesSsotInter.cfop[0]?.codigo || '6102';
  }, [acertoPersistido?.cfopSaidaSelecionado, item, operacaoTipo, opcoesSsotInterna, opcoesSsotInter]);

  const icmsInicial = useMemo(() => {
    const compativelRegime = (cod: string) =>
      ehSimplesOuMei ? cod.length === 3 : cod.length === 2;
    const p = limparDigitos(acertoPersistido?.cstCsosnSaidaSelecionado);
    if (compativelRegime(p)) return p;
    const comp = limparDigitos(obterCampoComp(item, 'CST/CSOSN'));
    if (compativelRegime(comp)) return comp;
    return opcoesSsotInterna.icms[0]?.codigo || (ehSimplesOuMei ? '102' : '00');
  }, [acertoPersistido?.cstCsosnSaidaSelecionado, item, opcoesSsotInterna, ehSimplesOuMei]);

  const cBenefInicial = useMemo(() => {
    const p = String(acertoPersistido?.cBenefSelecionado || '').trim().toUpperCase();
    if (p) return p;
    const comp = obterCampoComp(item, 'cBenef').toUpperCase();
    return comp || 'SEM_CBENEF';
  }, [acertoPersistido?.cBenefSelecionado, item]);

  const ipiInicial = useMemo(() => {
    const p = limparDigitos(acertoPersistido?.cstIpiSelecionado);
    if (p.length === 2) return p;
    const comp = limparDigitos(obterCampoComp(item, 'CST IPI'));
    if (comp.length === 2) return comp;
    return opcoesSsotInterna.ipi[0]?.codigo || '53';
  }, [acertoPersistido?.cstIpiSelecionado, item, opcoesSsotInterna]);

  const pisInicial = useMemo(() => {
    const p = limparDigitos(acertoPersistido?.cstPisCofinsSelecionado);
    if (p.length === 2) return p;
    const vig = limparDigitos(item.aliquotasVigentes.pisCofinsOuSimples.cstPisCofins);
    if (vig.length === 2 && vig !== '13') return vig;
    return opcoesSsotInterna.pisCofins[0]?.codigo || (ehSimplesOuMei ? '49' : '01');
  }, [acertoPersistido?.cstPisCofinsSelecionado, item, opcoesSsotInterna, ehSimplesOuMei]);

  const classTribInicial = useMemo(() => {
    const p = limparDigitos(acertoPersistido?.cClassTribSelecionado);
    if (p.length === 6) return p;
    const ref = item.aliquotasVigentes.reformaTributaria;
    const refCod = limparDigitos(ref.cClassTrib);
    if (!ref.enquadramentoPendente && refCod.length === 6) return refCod;
    return '';
  }, [acertoPersistido?.cClassTribSelecionado, item]);

  const [cfopSel, setCfopSel] = useState<string>(cfopInicial);
  const [icmsSel, setIcmsSel] = useState<string>(icmsInicial);
  const [cBenefSel, setCBenefSel] = useState<string>(cBenefInicial);
  const [ipiSel, setIpiSel] = useState<string>(ipiInicial);
  const [pisSel, setPisSel] = useState<string>(pisInicial);
  const [cClassSel, setCClassSel] = useState<string>(classTribInicial);
  const [buscaClassTrib, setBuscaClassTrib] = useState<string>('');
  const [mostrarCatalogoCompleto, setMostrarCatalogoCompleto] = useState<boolean>(false);
  const [mensagemLocal, setMensagemLocal] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(
    null
  );

  useEffect(() => {
    setCfopSel(cfopInicial);
    setIcmsSel(icmsInicial);
    setCBenefSel(cBenefInicial);
    setIpiSel(ipiInicial);
    setPisSel(pisInicial);
    setCClassSel(classTribInicial);
  }, [cfopInicial, icmsInicial, cBenefInicial, ipiInicial, pisInicial, classTribInicial]);

  const cBenefEfetivo = ehSimplesOuMei ? 'SEM_CBENEF' : cBenefSel || 'SEM_CBENEF';

  const validacaoCBenef = useMemo(
    () =>
      validarCompatibilidadeCBenef({
        uf: ufOrigNorm,
        regime: regimeTributario,
        cstOuCsosn: icmsSel,
        cBenef: cBenefEfetivo,
        ncm: ncmAlvo,
        dataFatoGerador,
      }),
    [ufOrigNorm, regimeTributario, icmsSel, cBenefEfetivo, ncmAlvo, dataFatoGerador]
  );

  const refinoCt = useMemo(
    () =>
      refinarOpcoesCClassTrib({
        ncm: ncmAlvo,
        descricao: item.descricaoProduto,
        regime: regimeTributario,
        anoApuracao: item.aliquotasVigentes.anoCalendario,
        dataFatoGerador,
        busca: buscaClassTrib,
      }),
    [
      ncmAlvo,
      item.descricaoProduto,
      regimeTributario,
      item.aliquotasVigentes.anoCalendario,
      dataFatoGerador,
      buscaClassTrib,
    ]
  );

  const cstIbsSincronizado = useMemo(() => {
    if (!cClassSel) return '';
    const check = validarClassTribOficial(cClassSel);
    if (check.valido && check.cstOficial) return check.cstOficial;
    const oficial = obterClassTribOficial(cClassSel);
    if (oficial?.cst) return String(oficial.cst).replace(/\D/g, '').slice(0, 3);
    return limparDigitos(acertoPersistido?.cstIbsCbsSelecionado);
  }, [cClassSel, acertoPersistido?.cstIbsCbsSelecionado]);

  const listaCfops = useMemo(() => {
    const mapa = new Map<string, { codigo: string; titulo: string }>();
    const combinado =
      operacaoTipo === 'interestadual'
        ? [...opcoesSsotInter.cfop, ...opcoesSsotInterna.cfop]
        : [...opcoesSsotInterna.cfop, ...opcoesSsotInter.cfop];
    for (const op of combinado) {
      if (!mapa.has(op.codigo)) {
        mapa.set(op.codigo, { codigo: op.codigo, titulo: op.titulo });
      }
    }
    for (const extra of [
      { codigo: '5405', titulo: '5405 — Venda interna mercadoria com ST retida (Substituído)' },
      { codigo: '6404', titulo: '6404 — Venda interestadual de mercadoria sujeita a ST (imposto já retido)' },
      { codigo: '6405', titulo: '6405 — Venda interestadual mercadoria com ST retida (Substituído)' },
      { codigo: '5102', titulo: '5102 — Venda interna mercadoria sem ST' },
      { codigo: '6102', titulo: '6102 — Venda interestadual para contribuinte (sem ST)' },
      { codigo: '6108', titulo: '6108 — Venda interestadual para consumidor final / PF (sem ST)' },
      { codigo: '5101', titulo: '5101 — Venda interna de produção própria' },
    ]) {
      if (!mapa.has(extra.codigo)) mapa.set(extra.codigo, extra);
    }
    if (cfopSel && /^[567]\d{3}$/.test(cfopSel) && !mapa.has(cfopSel)) {
      mapa.set(cfopSel, { codigo: cfopSel, titulo: `${cfopSel} — CFOP de saída informado` });
    }
    return Array.from(mapa.values());
  }, [opcoesSsotInterna.cfop, opcoesSsotInter.cfop, operacaoTipo, cfopSel]);

  const listaIcms = useMemo(() => {
    const mapa = new Map<string, { codigo: string; titulo: string }>();
    for (const op of opcoesSsotInterna.icms) {
      mapa.set(op.codigo, { codigo: op.codigo, titulo: op.titulo });
    }
    const extrasRegime = ehSimplesOuMei
      ? [
          { codigo: '500', titulo: '500 — ICMS cobrado anteriormente por ST (Substituído SN)' },
          { codigo: '102', titulo: '102 — Tributada pelo Simples Nacional sem permissão de crédito' },
          ...(regimeInfo !== 'MEI'
            ? [
                {
                  codigo: '101',
                  titulo: '101 — Tributada pelo Simples Nacional com permissão de crédito',
                },
                { codigo: '201', titulo: '201 — SN com permissão de crédito e cobrança de ST' },
              ]
            : []),
          { codigo: '202', titulo: '202 — SN sem permissão de crédito e cobrança de ST' },
          { codigo: '400', titulo: '400 — Não tributada pelo Simples Nacional' },
        ]
      : [
          { codigo: '60', titulo: '60 — ICMS cobrado anteriormente por ST (Substituído)' },
          { codigo: '00', titulo: '00 — Tributada integralmente' },
          { codigo: '20', titulo: '20 — Com redução de base de cálculo (Anexo VI)' },
          { codigo: '40', titulo: '40 — Isenta (Anexo V)' },
          { codigo: '41', titulo: '41 — Não tributada / não incidência' },
          { codigo: '51', titulo: '51 — Diferimento (Art. 28 Anexo VIII)' },
          { codigo: '70', titulo: '70 — Com redução de BC e cobrança de ICMS-ST' },
          { codigo: '10', titulo: '10 — Tributada e com cobrança de ICMS-ST (Substituto)' },
        ];
    for (const ex of extrasRegime) {
      if (!mapa.has(ex.codigo)) mapa.set(ex.codigo, ex);
    }
    return Array.from(mapa.values());
  }, [opcoesSsotInterna.icms, ehSimplesOuMei, regimeInfo]);

  const listaCbenef = useMemo(() => {
    const aplicaveis = listarBeneficiosFiscaisAplicaveis({
      uf: ufOrigNorm,
      regime: regimeTributario,
      cstOuCsosn: icmsSel,
      ncm: ncmAlvo,
      descricao: item.descricaoProduto,
      operacaoB2B: operacaoTipo === 'interna' || icmsSel === '20' || icmsSel === '51',
      dataFatoGerador,
    });
    const mapa = new Map<
      string,
      {
        codigo: string;
        rotulo: string;
        cstSugerido: string;
        aliquotaEfetivaPct: number | null;
        instrucaoEfd?: string;
        fundamentoLegal?: string;
      }
    >();
    for (const ben of aplicaveis) {
      const aliqTag =
        ben.aliquotaEfetivaPct !== null ? ` · carga ${ben.aliquotaEfetivaPct}%` : '';
      const cstTag = ben.codigo !== 'SEM_CBENEF' ? ` [CST ${ben.cstSugerido}${aliqTag}]` : '';
      mapa.set(ben.codigo, {
        codigo: ben.codigo,
        rotulo:
          ben.codigo === 'SEM_CBENEF'
            ? ben.titulo
            : `${ben.codigo} — ${ben.titulo}${cstTag}`,
        cstSugerido: ben.cstSugerido,
        aliquotaEfetivaPct: ben.aliquotaEfetivaPct,
        instrucaoEfd: ben.instrucaoEfd,
        fundamentoLegal: ben.fundamentoLegal,
      });
    }
    return Array.from(mapa.values());
  }, [ufOrigNorm, regimeTributario, icmsSel, ncmAlvo, item.descricaoProduto, operacaoTipo, dataFatoGerador]);

  const opcaoCbenefAtiva = useMemo(
    () => listaCbenef.find((o) => o.codigo === cBenefEfetivo) || listaCbenef[0],
    [listaCbenef, cBenefEfetivo]
  );

  const sugestoesSelectClassTrib = useMemo(() => {
    const mapa = new Map(refinoCt.sugestoesPrincipais.map((s) => [s.cClassTrib, s]));
    const sugCand = (item.sugestoesDeterministicas || []).find(
      (s: SugestaoClassificacaoCandidato) => limparDigitos(s.ncm) === ncmAlvo
    );
    for (const op of sugCand?.opcoesIbsCbs || []) {
      const cod = String(op.cClassTrib || '').replace(/\D/g, '').padStart(6, '0');
      if (/^\d{6}$/.test(cod) && !mapa.has(cod) && cod !== '000001') {
        mapa.set(cod, {
          cClassTrib: cod,
          cst: op.cstIbsCbs,
          descricao: op.descricao,
          tipoTributacao: '',
          reducaoPct: op.reducaoPct,
          statusV4: 'CONDICIONADA',
          fundamentoLegal: 'Sugestão determinística NCM',
          motivo: op.observacaoRegime || 'Sugestão determinística vinculada ao NCM.',
          predicadosPendentes: [],
        });
      }
    }
    return Array.from(mapa.values());
  }, [refinoCt.sugestoesPrincipais, item.sugestoesDeterministicas, ncmAlvo]);

  const codigosPrincipaisSet = useMemo(
    () => new Set(sugestoesSelectClassTrib.map((s) => s.cClassTrib)),
    [sugestoesSelectClassTrib]
  );

  const exibirCatalogoNoSelect =
    mostrarCatalogoCompleto ||
    buscaClassTrib.trim().length > 0 ||
    sugestoesSelectClassTrib.length === 0;

  const opcoesCatalogoExtras = useMemo(() => {
    if (!exibirCatalogoNoSelect) return [];
    return refinoCt.catalogoCompletoFiltrado.filter(
      (op) => !codigosPrincipaisSet.has(op.cClassTrib)
    );
  }, [exibirCatalogoNoSelect, refinoCt.catalogoCompletoFiltrado, codigosPrincipaisSet]);

  const opcaoRegularSeparada = useMemo(() => {
    if (codigosPrincipaisSet.has('000001')) return null;
    if (opcoesCatalogoExtras.some((o) => o.cClassTrib === '000001')) return null;
    const reg = obterClassTribOficial('000001');
    if (!reg) return null;
    return {
      cClassTrib: '000001',
      cst: String(reg.cst || '000').padStart(3, '0'),
      descricao: `${reg.tt || 'Tributação integral'} — ${reg.d || ''}`,
    };
  }, [codigosPrincipaisSet, opcoesCatalogoExtras]);

  const opcaoSelecionadaForaDaLista = useMemo(() => {
    if (!cClassSel) return null;
    if (codigosPrincipaisSet.has(cClassSel)) return null;
    if (opcoesCatalogoExtras.some((o) => o.cClassTrib === cClassSel)) return null;
    if (opcaoRegularSeparada?.cClassTrib === cClassSel) return null;
    const of = obterClassTribOficial(cClassSel);
    if (!of) return null;
    return {
      cClassTrib: cClassSel,
      cst: String(of.cst || '000').padStart(3, '0'),
      descricao: `${of.tt || ''} — ${of.d || ''}`.replace(/^ — /, ''),
    };
  }, [cClassSel, codigosPrincipaisSet, opcoesCatalogoExtras, opcaoRegularSeparada]);

  const handleConfirmar = async () => {
    if (!onConfirmarCampos) return;
    if (validacaoCBenef.bloqueadoRejeicao928_930) {
      setMensagemLocal({
        tipo: 'erro',
        texto: validacaoCBenef.mensagem,
      });
      return;
    }
    if (cClassSel && !validarClassTribOficial(cClassSel).valido) {
      setMensagemLocal({
        tipo: 'erro',
        texto: `cClassTrib "${cClassSel}" não consta na tabela oficial vigente da RFB (DEP-6).`,
      });
      return;
    }
    const justificativa = [
      `Confirmação granular: CFOP ${cfopSel}`,
      `${ehSimplesOuMei ? 'CSOSN' : 'CST'} ${icmsSel}`,
      `cBenef ${cBenefEfetivo}${opcaoCbenefAtiva?.aliquotaEfetivaPct !== null && opcaoCbenefAtiva?.aliquotaEfetivaPct !== undefined ? ` (${opcaoCbenefAtiva.aliquotaEfetivaPct}%)` : ''}`,
      `CST IPI ${ipiSel}`,
      `CST PIS/COFINS ${pisSel}`,
      cClassSel
        ? `IBS/CBS ${cstIbsSincronizado}/${cClassSel}`
        : refinoCt.dispensadoSimples2026
          ? 'Simples 2026 DAS (dispensa IBS/CBS)'
          : 'IBS/CBS pendente (DEP-6)',
    ].join(' · ');

    try {
      await onConfirmarCampos(item, {
        ncmSaida: ncmAlvo,
        cestSelecionado: cestAlvo,
        cfopSaidaSelecionado: cfopSel,
        cstCsosnSaidaSelecionado: icmsSel,
        cBenefSelecionado: cBenefEfetivo,
        cstIpiSelecionado: ipiSel,
        cstPisCofinsSelecionado: pisSel,
        cstIbsCbsSelecionado: cClassSel ? cstIbsSincronizado : '',
        cClassTribSelecionado: cClassSel,
        justificativaLegal: justificativa,
        aliquotaIcmsBeneficioPct:
          cBenefEfetivo !== 'SEM_CBENEF' ? validacaoCBenef.aliquotaEfetivaPct ?? null : null,
        fundamentoBeneficioLegal:
          cBenefEfetivo !== 'SEM_CBENEF' ? validacaoCBenef.fundamentoLegal : undefined,
      });
      setMensagemLocal({
        tipo: 'ok',
        texto: `Parâmetros granulares confirmados para ${item.codigoProduto}: CFOP ${cfopSel}, ${ehSimplesOuMei ? 'CSOSN' : 'CST'} ${icmsSel}, cBenef ${cBenefEfetivo}, IPI ${ipiSel}, PIS/COFINS ${pisSel}${cClassSel ? `, cClassTrib ${cClassSel}` : ''}.`,
      });
    } catch (err: unknown) {
      setMensagemLocal({
        tipo: 'erro',
        texto: err instanceof Error ? err.message : 'Falha ao confirmar parâmetros granulares.',
      });
    }
  };

  const estiloSelect: React.CSSProperties = {
    width: '100%',
    minHeight: '44px',
    padding: '6px 10px',
    borderRadius: 8,
    border: '1px solid var(--border-medium, var(--line))',
    background: 'var(--bg-card)',
    color: 'var(--ink)',
    fontSize: 12,
  };

  return (
    <div
      data-testid="confirmacao-granular-campos-card"
      style={{
        padding: 12,
        borderRadius: 12,
        border: `1px solid ${acertoPersistido ? 'var(--accent-emerald)' : 'var(--line)'}`,
        borderLeft: `4px solid ${acertoPersistido ? 'var(--accent-emerald)' : 'var(--accent-blue)'}`,
        background: 'var(--bg)',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 8,
        }}
      >
        <div>
          <h4 style={{ margin: 0, fontSize: 13.5, color: 'var(--ink)' }}>
            Confirmação Granular por Campo Fiscal (NCM {ncmAlvo || item.ncmAtual})
          </h4>
          <p style={{ margin: '2px 0 0', fontSize: 11.5, color: 'var(--ink-2)' }}>
            Confirme individualmente CFOP, CST/CSOSN, benefício fiscal (cBenef), IPI, PIS/COFINS e IBS/CBS (v4 / DEP-6).
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {acertoPersistido && (
            <span
              className="badge ok selo-oficial mono tabular-nums"
              style={{ fontSize: 11.5, fontWeight: 700, padding: '4px 10px' }}
            >
              ✓ Acerto Persistido ({formatarDataBr(acertoPersistido.confirmadoEm)})
            </span>
          )}
          {acertoPersistido && onReverterAcerto && (
            <button
              type="button"
              className="st-touch-target st-btn-secondary"
              disabled={salvando}
              onClick={() => {
                void onReverterAcerto(item);
              }}
              style={{ minHeight: '44px', minWidth: '44px', padding: '6px 12px', fontSize: 12 }}
            >
              Reverter acerto
            </button>
          )}
        </div>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
          gap: 10,
        }}
      >
        {/* 1. CFOP de Saída */}
        <div>
          <label
            htmlFor={cfopSelectId}
            style={{ display: 'block', fontSize: 11.5, fontWeight: 700, marginBottom: 4, color: 'var(--ink)' }}
          >
            CFOP de Saída
          </label>
          <select
            id={cfopSelectId}
            data-testid="select-granular-cfop"
            className="st-touch-target"
            value={cfopSel}
            disabled={salvando}
            onChange={(e) => setCfopSel(e.target.value)}
            style={estiloSelect}
          >
            {listaCfops.map((op) => (
              <option key={op.codigo} value={op.codigo}>
                {op.titulo}
              </option>
            ))}
          </select>
        </div>

        {/* 2. CST / CSOSN ICMS */}
        <div>
          <label
            htmlFor={icmsSelectId}
            style={{ display: 'block', fontSize: 11.5, fontWeight: 700, marginBottom: 4, color: 'var(--ink)' }}
          >
            {ehSimplesOuMei ? 'CSOSN (Simples / MEI)' : 'CST ICMS (Regime Normal)'}
          </label>
          <select
            id={icmsSelectId}
            data-testid="select-granular-icms"
            className="st-touch-target"
            value={icmsSel}
            disabled={salvando}
            onChange={(e) => setIcmsSel(e.target.value)}
            style={estiloSelect}
          >
            {listaIcms.map((op) => (
              <option key={op.codigo} value={op.codigo}>
                {op.titulo}
              </option>
            ))}
          </select>
        </div>

        {/* 3. cBenef Guiado (PR / SC / SP) com Trava 928/930 */}
        <div>
          <label
            htmlFor={cbenefSelectId}
            style={{ display: 'block', fontSize: 11.5, fontWeight: 700, marginBottom: 4, color: 'var(--ink)' }}
          >
            Benefício Fiscal / cBenef ({ufOrigNorm}) {ehSimplesOuMei ? '— CSOSN s/ cBenef' : ''}
          </label>
          <select
            id={cbenefSelectId}
            data-testid="select-granular-cbenef"
            className="st-touch-target"
            value={cBenefEfetivo}
            disabled={salvando || ehSimplesOuMei}
            onChange={(e) => {
              setCBenefSel(e.target.value);
              setMensagemLocal(null);
            }}
            style={estiloSelect}
          >
            {listaCbenef.map((op) => (
              <option key={op.codigo} value={op.codigo}>
                {op.rotulo}
              </option>
            ))}
          </select>
        </div>

        {/* 4. CST IPI */}
        <div>
          <label
            htmlFor={ipiSelectId}
            style={{ display: 'block', fontSize: 11.5, fontWeight: 700, marginBottom: 4, color: 'var(--ink)' }}
          >
            CST IPI (2 dígitos oficiais)
          </label>
          <select
            id={ipiSelectId}
            data-testid="select-granular-ipi"
            className="st-touch-target"
            value={ipiSel}
            disabled={salvando}
            onChange={(e) => setIpiSel(e.target.value)}
            style={estiloSelect}
          >
            {OPCOES_CST_IPI.map((op) => (
              <option key={op.codigo} value={op.codigo}>
                {op.titulo}
              </option>
            ))}
          </select>
        </div>

        {/* 5. CST PIS/COFINS */}
        <div>
          <label
            htmlFor={pisSelectId}
            style={{ display: 'block', fontSize: 11.5, fontWeight: 700, marginBottom: 4, color: 'var(--ink)' }}
          >
            CST PIS/COFINS
          </label>
          <select
            id={pisSelectId}
            data-testid="select-granular-piscofins"
            className="st-touch-target"
            value={pisSel}
            disabled={salvando}
            onChange={(e) => setPisSel(e.target.value)}
            style={estiloSelect}
          >
            {OPCOES_CST_PIS_COFINS.map((op) => (
              <option key={op.codigo} value={op.codigo}>
                {op.titulo}
              </option>
            ))}
          </select>
        </div>

        {/* 6. cClassTrib Refinado v4 + Busca + Catálogo */}
        <div style={{ gridColumn: '1 / -1' }}>
          <label
            htmlFor={classTribSelectId}
            style={{ display: 'block', fontSize: 11.5, fontWeight: 700, marginBottom: 4, color: 'var(--ink)' }}
          >
            cClassTrib + CST IBS/CBS (Motor v4 · DEP-6)
          </label>

          {refinoCt.dispensadoSimples2026 && (
            <div
              role="note"
              data-testid="aviso-dispensa-simples-2026"
              style={{
                marginBottom: 8,
                padding: '6px 10px',
                borderRadius: 6,
                border: '1px solid var(--accent-blue)',
                background: 'var(--accent-blue-subtle)',
                fontSize: 11.5,
                color: 'var(--ink)',
              }}
            >
              <strong>Dispensa Simples 2026:</strong> {refinoCt.motivoDispensa}
            </div>
          )}

          {sugestoesSelectClassTrib.length > 0 && (
            <div
              data-testid="chips-sugestoes-cclasstrib"
              style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}
            >
              {sugestoesSelectClassTrib.map((sug) => {
                const ativo = cClassSel === sug.cClassTrib;
                return (
                  <button
                    key={sug.cClassTrib}
                    type="button"
                    data-testid={`chip-cclasstrib-${sug.cClassTrib}`}
                    aria-pressed={ativo}
                    disabled={salvando}
                    onClick={() => {
                      setCClassSel(sug.cClassTrib);
                      setMensagemLocal(null);
                    }}
                    className="st-touch-target"
                    style={{
                      minHeight: '44px',
                      padding: '6px 10px',
                      borderRadius: 8,
                      cursor: 'pointer',
                      border: ativo ? '2px solid var(--accent-blue)' : '1px solid var(--line)',
                      background: ativo ? 'var(--accent-blue-subtle)' : 'var(--bg-card)',
                      color: 'var(--ink)',
                      fontSize: 11.5,
                      textAlign: 'left',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                    }}
                    title={sug.motivo}
                  >
                    <span className="mono" style={{ fontWeight: 700 }}>
                      CST {sug.cst} · {sug.cClassTrib}
                    </span>
                    <span className="badge blue mono" style={{ fontSize: 10 }}>
                      {ROTULO_STATUS_CHIP[sug.statusV4]}
                      {sug.reducaoPct > 0 ? ` · -${sug.reducaoPct}%` : ''}
                    </span>
                    {sug.predicadosPendentes.length > 0 && (
                      <span style={{ fontSize: 10.5, color: 'var(--warn)' }}>
                        ({sug.predicadosPendentes.length} req.)
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 8,
              alignItems: 'center',
              marginBottom: 8,
            }}
          >
            <div style={{ flex: '1 1 220px' }}>
              <label htmlFor={buscaClassTribId} className="sr-only">
                Buscar código cClassTrib ou CST na tabela RFB
              </label>
              <input
                id={buscaClassTribId}
                data-testid="input-busca-cclasstrib"
                type="search"
                className="st-touch-target"
                placeholder="Buscar cClassTrib por código (6 dígitos), CST ou texto..."
                value={buscaClassTrib}
                disabled={salvando}
                onChange={(e) => setBuscaClassTrib(e.target.value)}
                style={estiloSelect}
              />
            </div>
            <button
              type="button"
              data-testid="btn-toggle-catalogo-cclasstrib"
              aria-expanded={mostrarCatalogoCompleto}
              disabled={salvando}
              onClick={() => setMostrarCatalogoCompleto((prev) => !prev)}
              className="st-touch-target st-btn-secondary"
              style={{ minHeight: '44px', padding: '6px 12px', fontSize: 12 }}
            >
              {mostrarCatalogoCompleto
                ? 'Ocultar catálogo completo RFB'
                : `Mostrar catálogo completo RFB (${refinoCt.catalogoCompletoFiltrado.length} códigos)`}
            </button>
          </div>

          <select
            id={classTribSelectId}
            data-testid="select-granular-cclasstrib"
            className="st-touch-target"
            value={cClassSel}
            disabled={salvando}
            onChange={(e) => {
              setCClassSel(e.target.value);
              setMensagemLocal(null);
            }}
            style={estiloSelect}
          >
            <option value="">Selecionar enquadramento oficial (DEP-6)</option>
            {sugestoesSelectClassTrib.length > 0 && (
              <optgroup label="Sugestões Ranqueadas para este NCM">
                {sugestoesSelectClassTrib.map((op) => (
                  <option key={`sug-${op.cClassTrib}`} value={op.cClassTrib}>
                    CST {op.cst} · {op.cClassTrib} [{ROTULO_STATUS_CHIP[op.statusV4]}] — {op.descricao.slice(0, 72)}
                  </option>
                ))}
              </optgroup>
            )}
            {opcaoRegularSeparada && (
              <optgroup label="Alternativa Regular (Opção Híbrida / Manual)">
                <option value={opcaoRegularSeparada.cClassTrib}>
                  CST {opcaoRegularSeparada.cst} · {opcaoRegularSeparada.cClassTrib} — {opcaoRegularSeparada.descricao.slice(0, 72)}
                </option>
              </optgroup>
            )}
            {opcoesCatalogoExtras.length > 0 && (
              <optgroup label="Catálogo Completo RFB Filtrado">
                {opcoesCatalogoExtras.map((op) => (
                  <option key={`cat-${op.cClassTrib}`} value={op.cClassTrib}>
                    CST {op.cst} · {op.cClassTrib} — {op.descricao.slice(0, 72)}
                  </option>
                ))}
              </optgroup>
            )}
            {opcaoSelecionadaForaDaLista && (
              <option value={opcaoSelecionadaForaDaLista.cClassTrib}>
                CST {opcaoSelecionadaForaDaLista.cst} · {opcaoSelecionadaForaDaLista.cClassTrib} — {opcaoSelecionadaForaDaLista.descricao.slice(0, 72)}
              </option>
            )}
          </select>
          <div style={{ marginTop: 4, fontSize: 11, color: 'var(--ink-2)' }}>
            CST IBS/CBS sincronizado:{' '}
            <strong data-testid="badge-granular-cst-ibscbs" className="mono">
              {cClassSel
                ? cstIbsSincronizado || '—'
                : refinoCt.dispensadoSimples2026
                  ? 'DISPENSADO_SN_2026'
                  : 'A_CONFIRMAR (DEP-6)'}
            </strong>
          </div>
        </div>
      </div>

      {/* Trava Anti-Rejeição 928/930 + Botão de Sincronização CST/cBenef */}
      {validacaoCBenef.bloqueadoRejeicao928_930 && (
        <div
          role="alert"
          data-testid="alerta-trava-rejeicao-928-930"
          style={{
            padding: '8px 12px',
            borderRadius: 6,
            border: '1px solid var(--border-crimson, var(--bad))',
            background: 'var(--accent-crimson-subtle)',
            color: 'var(--ink)',
            fontSize: 12,
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <div>
            <strong style={{ color: 'var(--bad)' }}>
              ⛔ Trava Anti-Rejeição 928/930:
            </strong>{' '}
            {validacaoCBenef.mensagem}
          </div>
          {validacaoCBenef.cstSugerido && !ehSimplesOuMei && (
            <button
              type="button"
              data-testid="btn-aplicar-beneficio-sincronizar"
              className="st-touch-target btn"
              disabled={salvando}
              onClick={() => {
                setIcmsSel(validacaoCBenef.cstSugerido!);
                setMensagemLocal(null);
              }}
              style={{ minHeight: '44px', padding: '6px 12px', fontSize: 12, fontWeight: 700 }}
            >
              Aplicar benefício e sincronizar CST {validacaoCBenef.cstSugerido}
            </button>
          )}
        </div>
      )}

      {!validacaoCBenef.bloqueadoRejeicao928_930 && validacaoCBenef.exigeCBenef && (
        <div
          role="note"
          data-testid="alerta-exige-cbenef"
          style={{
            padding: '6px 10px',
            borderRadius: 6,
            border: '1px solid var(--accent-amber)',
            background: 'var(--accent-amber-subtle)',
            color: 'var(--ink)',
            fontSize: 11.5,
          }}
        >
          <strong>⚠️ Obrigatório informar cBenef ({ufOrigNorm}):</strong> {validacaoCBenef.mensagem}
        </div>
      )}

      {!validacaoCBenef.bloqueadoRejeicao928_930 && cBenefEfetivo !== 'SEM_CBENEF' && (
        <div
          data-testid="resumo-beneficio-ativo"
          style={{
            padding: '6px 10px',
            borderRadius: 6,
            border: '1px solid var(--accent-blue)',
            background: 'var(--accent-blue-subtle)',
            fontSize: 11.5,
            color: 'var(--ink)',
          }}
        >
          <strong>Benefício {cBenefEfetivo}:</strong> {validacaoCBenef.mensagem}
          {opcaoCbenefAtiva?.fundamentoLegal ? ` · ${opcaoCbenefAtiva.fundamentoLegal}` : ''}
          {opcaoCbenefAtiva?.instrucaoEfd ? ` · EFD: ${opcaoCbenefAtiva.instrucaoEfd}` : ''}
        </div>
      )}

      <div
        role="status"
        aria-live="polite"
        data-testid="feedback-granular-card"
        style={{
          fontSize: 12,
          color:
            mensagemLocal?.tipo === 'erro'
              ? 'var(--bad)'
              : mensagemLocal
                ? 'var(--ok)'
                : 'var(--ink-2)',
          minHeight: 18,
        }}
      >
        {mensagemLocal?.texto || ''}
      </div>

      {onConfirmarCampos && (
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            data-testid="btn-confirmar-granular"
            className="st-touch-target btn"
            disabled={salvando}
            onClick={() => {
              void handleConfirmar();
            }}
            style={{ minHeight: '44px', minWidth: '44px', padding: '8px 16px', fontSize: 12.5, fontWeight: 700 }}
          >
            {salvando ? 'Persistindo...' : 'Confirmar e Persistir Parâmetros'}
          </button>
        </div>
      )}
    </div>
  );
}
