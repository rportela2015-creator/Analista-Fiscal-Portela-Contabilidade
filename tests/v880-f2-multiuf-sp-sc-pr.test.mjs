import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import {
  resolverCestMvaSeguro,
  calcularMvaAjustadaInterestadual,
  calcularMvaEfetivaSc,
  obterTabelaMvaPrSaneada,
} from '../lib/fiscal/cest-mva-resolver.ts';
import {
  resolverAliquotaModalUfBitemporal,
  resolverAliquotasVigentesDePara,
} from '../lib/fiscal/de-para/aliquotas-vigentes.ts';
import {
  listarBeneficiosFiscaisAplicaveis,
  validarCompatibilidadeCBenef,
} from '../lib/fiscal/refino-cclasstrib-beneficios.ts';
import { avaliarDesconformidadeDePara } from '../lib/fiscal/de-para/regras-desconformidade.ts';
import { construirItemDePara } from '../lib/fiscal/de-para/builder-de-para.ts';
import { DecimalHalfEven } from '../lib/math/decimal-fiscal.ts';

function criarEntradaDeParaBase(overrides = {}) {
  return {
    trilha: 'SAIDA_ERP',
    codigoProduto: 'ARG-01',
    descricaoProduto: 'Argamassa industrializada colante',
    ncmAtual: '38245000',
    cstOuCsosnAtual: '60',
    cestAtual: '1000200',
    cfopAtual: '5405',
    aliqIcmsAplicadaPct: 0,
    aliqPisAplicadaPct: 1.65,
    aliqCofinsAplicadaPct: 7.6,
    aliqIpiAplicadaPct: 0,
    regimeTributario: 'lucro_real',
    crtEmitente: '3',
    ufOrigem: 'SP',
    ufDestino: 'SP',
    anoCalendario: 2026,
    dataFatoGerador: '2026-12-09',
    ...overrides,
  };
}

test('F2-1a: SP bitemporal ST — ondas SRE 64/2025, 34/2026, 52/2026 e 54/2026 + CAT 28/2020', () => {
  // 1) 3824.50.00 / CEST 10.002.00: ainda sujeito a ST em 2026-12-09, revogado em 2027-02-01 (SRE 52/2026)
  const spArgamassaAntes = resolverCestMvaSeguro({
    ncm: '38245000',
    cest: '1000200',
    descricao: 'Argamassa colante AC-II',
    uf: 'SP',
    dataFatoGerador: '2026-12-09',
  });
  assert.equal(spArgamassaAntes.sujeitoSt, true);
  assert.equal(spArgamassaAntes.excluidoDaSt, false);

  const spArgamassaDepois = resolverCestMvaSeguro({
    ncm: '38245000',
    cest: '1000200',
    descricao: 'Argamassa colante AC-II',
    uf: 'SP',
    dataFatoGerador: '2027-02-01',
  });
  assert.equal(spArgamassaDepois.sujeitoSt, false);
  assert.equal(spArgamassaDepois.excluidoDaSt, true);
  assert.equal(spArgamassaDepois.codigoRevogacaoSp, 'REVOGADO_SP_SRE_52_2026');
  assert.ok(spArgamassaDepois.orientacaoCreditoEstoque?.includes('CAT'));
  assert.ok(spArgamassaDepois.orientacaoCreditoEstoque?.includes('28/2020'));
  assert.ok(spArgamassaDepois.cstRecomendadosPosRevogacao?.includes('00'));

  // De-Para em 2027-02-01 deve rejeitar CST 10/60 e definir CEST: '—'
  const deParaArgamassa2027 = construirItemDePara(
    criarEntradaDeParaBase({
      ncmAtual: '38245000',
      cestAtual: '1000200',
      cstOuCsosnAtual: '60',
      cfopAtual: '5405',
      dataFatoGerador: '2027-02-01',
      anoCalendario: 2027,
    })
  );
  const campoCest = deParaArgamassa2027.camposComparativos.find((c) => c.campo === 'CEST');
  const campoCst = deParaArgamassa2027.camposComparativos.find((c) => c.campo === 'CST/CSOSN');
  assert.equal(campoCest?.valorRecomendado, '—');
  assert.ok(
    ['00', '20', '40', '41', '51'].includes(String(campoCst?.valorRecomendado)),
    `CST recomendado pos-revogacao inesperado: ${campoCst?.valorRecomendado}`
  );
  const descSp = deParaArgamassa2027.ocorrencias.find(
    (d) => d.codigo === 'ST_APLICADA_NCM_EXCLUIDO_SP'
  );
  assert.ok(descSp, 'Deve apontar desconformidade ST_APLICADA_NCM_EXCLUIDO_SP');
  assert.ok(
    descSp.baseLegal?.includes('REVOGADO_SP_SRE_52_2026') ||
      descSp.detalhe?.includes('REVOGADO_SP_SRE_52_2026')
  );

  // 2) Autopeças 8708.29.99: ST em 2026-09-15, revogado em 2026-10-01 (SRE 34/2026)
  const spAutopecaAntes = resolverCestMvaSeguro({
    ncm: '87082999',
    cest: '0101200',
    descricao: 'Para-choque dianteiro automotivo',
    uf: 'SP',
    dataFatoGerador: '2026-09-15',
  });
  assert.equal(spAutopecaAntes.sujeitoSt, true);
  assert.equal(spAutopecaAntes.excluidoDaSt, false);

  const spAutopecaDepois = resolverCestMvaSeguro({
    ncm: '87082999',
    cest: '0101200',
    descricao: 'Para-choque dianteiro automotivo',
    uf: 'SP',
    dataFatoGerador: '2026-10-01',
  });
  assert.equal(spAutopecaDepois.sujeitoSt, false);
  assert.equal(spAutopecaDepois.excluidoDaSt, true);
  assert.equal(spAutopecaDepois.codigoRevogacaoSp, 'REVOGADO_SP_SRE_34_2026');

  // 3) Doces e geleias 17.094.00 revogados em 2026 (Portaria SRE 64/2025)
  const spDoces2026 = resolverCestMvaSeguro({
    ncm: '20079990',
    cest: '1709400',
    descricao: 'Geleia de morango tradicional',
    uf: 'SP',
    dataFatoGerador: '2026-05-01',
  });
  assert.equal(spDoces2026.sujeitoSt, false);
  assert.equal(spDoces2026.excluidoDaSt, true);
  assert.equal(spDoces2026.codigoRevogacaoSp, 'REVOGADO_SP_SRE_64_2025');

  // 4) Ferro elétrico 21.044.00 (8516.40.00): ST em 2026-12-09 (excluído da onda 34/2026), revogado em 2027-02-01 (SRE 52/2026)
  const spFerroAntes = resolverCestMvaSeguro({
    ncm: '85164000',
    cest: '2104400',
    descricao: 'Ferro de passar roupas a vapor',
    uf: 'SP',
    dataFatoGerador: '2026-12-09',
  });
  assert.equal(spFerroAntes.sujeitoSt, true);
  assert.equal(spFerroAntes.excluidoDaSt, false);

  const spFerroDepois = resolverCestMvaSeguro({
    ncm: '85164000',
    cest: '2104400',
    descricao: 'Ferro de passar roupas a vapor',
    uf: 'SP',
    dataFatoGerador: '2027-02-01',
  });
  assert.equal(spFerroDepois.sujeitoSt, false);
  assert.equal(spFerroDepois.excluidoDaSt, true);
  assert.equal(spFerroDepois.codigoRevogacaoSp, 'REVOGADO_SP_SRE_52_2026');

  // 5) Bebidas quentes/energéticos 03.013.00: ST em 2026-12-09, revogado em 2027-04-01 (SRE 54/2026)
  const spEnergeticoAntes = resolverCestMvaSeguro({
    ncm: '22029900',
    cest: '0301300',
    descricao: 'Bebida energetica lata 250ml',
    uf: 'SP',
    dataFatoGerador: '2026-12-09',
  });
  assert.equal(spEnergeticoAntes.sujeitoSt, true);
  assert.equal(spEnergeticoAntes.excluidoDaSt, false);

  const spEnergeticoDepois = resolverCestMvaSeguro({
    ncm: '22029900',
    cest: '0301300',
    descricao: 'Bebida energetica lata 250ml',
    uf: 'SP',
    dataFatoGerador: '2027-04-01',
  });
  assert.equal(spEnergeticoDepois.sujeitoSt, false);
  assert.equal(spEnergeticoDepois.excluidoDaSt, true);
  assert.equal(spEnergeticoDepois.codigoRevogacaoSp, 'REVOGADO_SP_SRE_54_2026');
});

test('F2-1b: SP cBenef — transicao SEM CBENEF antes de 2026-07-01 vs bloqueio >= 2026-07-01', () => {
  // Antes de 2026-07-01: SEM CBENEF aceito em transicao
  const semCbenefTransicao = validarCompatibilidadeCBenef({
    uf: 'SP',
    regime: 'normal',
    cstOuCsosn: '20',
    cBenef: 'SEM CBENEF',
    ncm: '02013000',
    dataFatoGerador: '2026-06-30',
  });
  assert.equal(semCbenefTransicao.valido, true);

  // A partir de 2026-07-01: SEM CBENEF bloqueado
  const semCbenefBloqueado = validarCompatibilidadeCBenef({
    uf: 'SP',
    regime: 'normal',
    cstOuCsosn: '20',
    cBenef: 'SEM CBENEF',
    ncm: '02013000',
    dataFatoGerador: '2026-07-01',
  });
  assert.equal(semCbenefBloqueado.valido, false);
  assert.equal(semCbenefBloqueado.bloqueadoRejeicao928_930, true);

  // Codigo SP valido com CST compativel
  const spValido = validarCompatibilidadeCBenef({
    uf: 'SP',
    regime: 'normal',
    cstOuCsosn: '20',
    cBenef: 'SP020030',
    ncm: '02013000',
    dataFatoGerador: '2026-08-01',
  });
  assert.equal(spValido.valido, true);

  // Ausencia de cBenef em CST 20 SP a partir de 2026-07-01 gera desconformidade em avaliarDesconformidadeDePara
  const resDesc = avaliarDesconformidadeDePara({
    trilha: 'SAIDA_ERP',
    ncmAtual: '02013000',
    descricaoProduto: 'Carne bovina sem osso',
    cstOuCsosnAtual: '20',
    cestAtual: '',
    cBenefAtual: '',
    cfopAtual: '5102',
    aliqIcmsAplicadaPct: 7,
    regimeTributario: 'lucro_real',
    crtEmitente: '3',
    ufOrigem: 'SP',
    ufDestino: 'SP',
    dataFatoGerador: '2026-08-15',
    anoCalendario: 2026,
  });
  assert.ok(
    resDesc.ocorrencias.some((d) => d.codigo === 'CONFLITO_CBENEF_REJEICAO_928'),
    'Deve acusar CONFLITO_CBENEF_REJEICAO_928 quando CST 20 em SP estiver sem cBenef apos 2026-07-01'
  );
});

test('F2-2: SC modal 17% (FECOP 0%), reducao -30% MVA Simples em DecimalHalfEven, Tabela 5.2A e N12-85/N14a-10', () => {
  // 1) Modal SC 17% sem FECOP
  const modalSc = resolverAliquotaModalUfBitemporal('SC', '25230000', '2026-08-01');
  assert.equal(modalSc.aliquotaBasePct, 17);
  assert.equal(modalSc.fecopPct, 0);
  assert.equal(modalSc.aliquotaTotalPct, 17);

  // 2) Reducao de 30% na MVA de SC para destinatario Simples Nacional com DecimalHalfEven
  const red30 = calcularMvaEfetivaSc({
    mvaOriginalPct: 45.67,
    destinatarioSimplesNacional: true,
    segmentoElegivel: true,
  });
  const esperadoRed30 = new DecimalHalfEven(45.67).times('0.70').toDecimalPlaces(2).toNumber();
  assert.equal(red30.mvaEfetivaPct, esperadoRed30);
  assert.equal(red30.reducaoAplicadaPct, 30);

  // Integrado via resolverCestMvaSeguro e resolverAliquotasVigentesDePara para cimento 25230000 em SC
  const scCimentoNormal = resolverCestMvaSeguro({
    ncm: '25230000',
    descricao: 'Cimento Portland CP-II',
    uf: 'SC',
    dataFatoGerador: '2026-08-01',
    destinatarioSimplesNacional: false,
  });
  assert.equal(scCimentoNormal.sujeitoSt, true);
  assert.equal(scCimentoNormal.excluidoDaSt, false);
  assert.ok(scCimentoNormal.mvaOriginalPct && scCimentoNormal.mvaOriginalPct > 0);

  const scCimentoSimples = resolverCestMvaSeguro({
    ncm: '25230000',
    descricao: 'Cimento Portland CP-II',
    uf: 'SC',
    dataFatoGerador: '2026-08-01',
    destinatarioSimplesNacional: true,
  });
  const esperadoScCimento = new DecimalHalfEven(scCimentoNormal.mvaOriginalPct)
    .times('0.70')
    .toDecimalPlaces(2)
    .toNumber();
  assert.equal(scCimentoSimples.mvaEfetivaScPct, esperadoScCimento);
  assert.equal(scCimentoSimples.reducaoMvaSimplesScPct, 30);

  const aliqScSimples = resolverAliquotasVigentesDePara({
    ncm: '25230000',
    descricaoProduto: 'Cimento Portland CP-II',
    ufOrigem: 'SC',
    ufDestino: 'SC',
    regimeTributario: 'simples',
    crtEmitente: '3',
    crtDestinatario: '1',
    dataFatoGerador: '2026-08-01',
    anoCalendario: 2026,
  });
  assert.equal(aliqScSimples.icmsInternoBasePrPct, 17);
  assert.equal(aliqScSimples.fecopPct, 0);
  assert.equal(aliqScSimples.mvaBaseAntesAjustePct, esperadoScCimento);

  // 3) Tabela 5.2A SC: SC810255 vigencia 2025-09-01, SC810256, SC810246, SC820030, SC820003, SC820058, SC840025
  const listaScAntes = listarBeneficiosFiscaisAplicaveis({
    uf: 'SC',
    regime: 'normal',
    dataFatoGerador: '2025-08-15',
  });
  assert.ok(
    !listaScAntes.some((b) => b.codigo === 'SC810255'),
    'SC810255 nao deve estar vigente antes de 2025-09-01'
  );

  const listaScDepois = listarBeneficiosFiscaisAplicaveis({
    uf: 'SC',
    regime: 'normal',
    dataFatoGerador: '2026-02-01',
  });
  for (const cod of [
    'SC810255',
    'SC810256',
    'SC810246',
    'SC820030',
    'SC820003',
    'SC820058',
    'SC840025',
  ]) {
    assert.ok(
      listaScDepois.some((b) => b.codigo === cod),
      `Beneficio SC ${cod} deve constar na Tabela 5.2A`
    );
  }

  // 4) Regras SC N12-85 e N14a-10 (SC85xxxx permitido em CST 00, bloqueado em CST 10/60)
  const sc85Cst00 = validarCompatibilidadeCBenef({
    uf: 'SC',
    regime: 'normal',
    cstOuCsosn: '00',
    cBenef: 'SC850021',
    dataFatoGerador: '2026-08-01',
  });
  assert.equal(sc85Cst00.valido, true);
  assert.equal(sc85Cst00.regraSefazUf, 'N14a-10');

  const sc85102Cst00 = validarCompatibilidadeCBenef({
    uf: 'SC',
    regime: 'normal',
    cstOuCsosn: '00',
    cBenef: 'SC850102',
    dataFatoGerador: '2026-08-01',
  });
  assert.equal(sc85102Cst00.valido, true);
  assert.equal(sc85102Cst00.regraSefazUf, 'N14a-10');

  for (const cstSt of ['10', '60']) {
    const sc85St = validarCompatibilidadeCBenef({
      uf: 'SC',
      regime: 'normal',
      cstOuCsosn: cstSt,
      cBenef: 'SC850021',
      dataFatoGerador: '2026-08-01',
    });
    assert.equal(sc85St.valido, false);
    assert.equal(sc85St.bloqueadoRejeicao928_930, true);
    assert.equal(sc85St.regraSefazUf, 'N14a-10');
  }

  // N12-85: CST 40 com SC85xxxx (credito presumido) deve falhar; CST 40 com SC810255 valido
  const scCst40Com85 = validarCompatibilidadeCBenef({
    uf: 'SC',
    regime: 'normal',
    cstOuCsosn: '40',
    cBenef: 'SC850021',
    dataFatoGerador: '2026-08-01',
  });
  assert.equal(scCst40Com85.valido, false);
  assert.equal(scCst40Com85.regraSefazUf, 'N12-85');

  const scCst40Com81 = validarCompatibilidadeCBenef({
    uf: 'SC',
    regime: 'normal',
    cstOuCsosn: '40',
    cBenef: 'SC810255',
    dataFatoGerador: '2026-08-01',
  });
  assert.equal(scCst40Com81.valido, true);
});

test('F2-3a: PR saneamento MVA (33071000=52.23, cerveja/chope 140%, cimento 20%, bebidas quentes 61.38%, LED 63.67%, salgadinho 55.15%, chocolate 70.95%) e MVA ajustada Conv. 35/2011', () => {
  // Sanidade global sobre a tabela saneada contra residuos de OCR (< 10% ou > 400%)
  const itensPrSaneados = obterTabelaMvaPrSaneada();
  const invalidos = itensPrSaneados.filter(
    (it) =>
      typeof it.mvaOriginalPct !== 'number' ||
      it.mvaOriginalPct < 10 ||
      it.mvaOriginalPct > 400
  );
  assert.deepEqual(
    invalidos,
    [],
    `Encontradas MVAs fora de faixa [10, 400] na tabela PR saneada: ${JSON.stringify(invalidos)}`
  );

  // 3307.10.00 / CEST 20.026.00 (corrigido 5 -> 52.23 via overlay rules/pr-mva-saneamento.json)
  const barbaPr = resolverCestMvaSeguro({
    ncm: '33071000',
    cest: '2002600',
    descricao: 'Creme de barbear tubo',
    uf: 'PR',
    dataFatoGerador: '2026-08-01',
  });
  assert.equal(barbaPr.mvaOriginalPct, 52.23);

  // Cerveja & Chope 140%
  const cervejaPr = resolverCestMvaSeguro({
    ncm: '22030000',
    cest: '0302100',
    descricao: 'Cerveja pilsen lata 350ml',
    uf: 'PR',
    dataFatoGerador: '2026-08-01',
  });
  assert.equal(cervejaPr.mvaOriginalPct, 140);

  const chopePr = resolverCestMvaSeguro({
    ncm: '22030000',
    cest: '0302200',
    descricao: 'Chope barril 30L',
    uf: 'PR',
    dataFatoGerador: '2026-08-01',
  });
  assert.equal(chopePr.mvaOriginalPct, 140);

  // Cimento 20%
  const cimentoPr = resolverCestMvaSeguro({
    ncm: '25232910',
    descricao: 'Cimento Portland comum 50kg',
    uf: 'PR',
    dataFatoGerador: '2026-08-01',
  });
  assert.equal(cimentoPr.mvaOriginalPct, 20);

  // Bebidas quentes 61.38%
  const cachacaPr = resolverCestMvaSeguro({
    ncm: '22084000',
    cest: '0200300',
    descricao: 'Cachaca aguardente de cana 1L',
    uf: 'PR',
    dataFatoGerador: '2026-08-01',
  });
  assert.equal(cachacaPr.mvaOriginalPct, 61.38);

  // Lampada LED 63.67%
  const ledPr = resolverCestMvaSeguro({
    ncm: '85395200',
    cest: '0900500',
    descricao: 'Lampada LED bulbo 9W',
    uf: 'PR',
    dataFatoGerador: '2026-08-01',
  });
  assert.equal(ledPr.mvaOriginalPct, 63.67);

  // Salgadinho 55.15%
  const salgadinhoPr = resolverCestMvaSeguro({
    ncm: '19059090',
    cest: '1703100',
    descricao: 'Salgadinho de milho sabor queijo',
    uf: 'PR',
    dataFatoGerador: '2026-08-01',
  });
  assert.equal(salgadinhoPr.mvaOriginalPct, 55.15);

  // Chocolate 1806.90.00 -> 70.95%
  const chocolatePr = resolverCestMvaSeguro({
    ncm: '18069000',
    cest: '1700300',
    descricao: 'Bombom de chocolate sortido',
    uf: 'PR',
    dataFatoGerador: '2026-08-01',
  });
  assert.equal(chocolatePr.mvaOriginalPct, 70.95);

  // MVA Ajustada Interestadual Conv. ICMS 35/2011: SP -> PR (12% -> 19.5%)
  const aj12 = calcularMvaAjustadaInterestadual({
    mvaOriginalPct: 70.95,
    aliqInterPct: 12,
    aliqIntraDestinoPct: 19.5,
    remetenteSimplesNacional: false,
  });
  const esperadoAj12 = new DecimalHalfEven(1)
    .plus(new DecimalHalfEven(70.95).dividedBy(100))
    .times(new DecimalHalfEven(1).minus(new DecimalHalfEven(12).dividedBy(100)))
    .dividedBy(new DecimalHalfEven(1).minus(new DecimalHalfEven(19.5).dividedBy(100)))
    .minus(1)
    .times(100)
    .toDecimalPlaces(2)
    .toNumber();
  assert.equal(aj12.mvaAplicadaPct, esperadoAj12);
  assert.equal(aj12.tipoMva, 'AJUSTADA');

  // Importado 4% -> 19.5%
  const aj4 = calcularMvaAjustadaInterestadual({
    mvaOriginalPct: 70.95,
    aliqInterPct: 4,
    aliqIntraDestinoPct: 19.5,
    remetenteSimplesNacional: false,
  });
  assert.ok(aj4.mvaAplicadaPct > aj12.mvaAplicadaPct);
  assert.equal(aj4.tipoMva, 'AJUSTADA');

  // Remetente Simples Nacional preserva MVA original (Convenio ICMS 35/2011)
  const ajSimples = calcularMvaAjustadaInterestadual({
    mvaOriginalPct: 70.95,
    aliqInterPct: 12,
    aliqIntraDestinoPct: 19.5,
    remetenteSimplesNacional: true,
  });
  assert.equal(ajSimples.mvaAplicadaPct, 70.95);
  assert.equal(ajSimples.tipoMva, 'ORIGINAL_CONV_35_2011');
});

test('F2-3b: Preservacao das guardas v8.7.1-E1, fronteira DEP-1 e hookcheck', async () => {
  // 12119090 cha de boldo nao cai em cosmetico 20.001.00
  const chaPr = resolverCestMvaSeguro({
    ncm: '12119090',
    descricao: 'Cha de boldo em folhas',
    uf: 'PR',
    dataFatoGerador: '2026-08-01',
  });
  assert.notEqual(chaPr.cestTabela, '2000100');

  // 21069050 goma de mascar sem acucar nao recebe 03.012.00 nem 03.013.00
  const gomaPr = resolverCestMvaSeguro({
    ncm: '21069050',
    descricao: 'Goma de mascar sem acucar menta',
    uf: 'PR',
    dataFatoGerador: '2026-08-01',
  });
  assert.notEqual(gomaPr.cestTabela, '0301200');
  assert.notEqual(gomaPr.cestTabela, '0301300');

  // 19059090 pao frances nao vira salgadinho 17.031.00
  const paoPr = resolverCestMvaSeguro({
    ncm: '19059090',
    descricao: 'Pao frances fresco unidade',
    uf: 'PR',
    dataFatoGerador: '2026-08-01',
  });
  assert.notEqual(paoPr.cestTabela, '1703100');

  // Fronteira DEP-1: zero imports node:* nos arquivos editados em lib/
  const arquivosLib = [
    'lib/fiscal/cest-mva-resolver.ts',
    'lib/fiscal/de-para/aliquotas-vigentes.ts',
    'lib/fiscal/refino-cclasstrib-beneficios.ts',
    'lib/fiscal/de-para/regras-desconformidade.ts',
    'lib/fiscal/de-para/builder-de-para.ts',
  ];
  for (const arq of arquivosLib) {
    const src = await fs.readFile(arq, 'utf8');
    assert.ok(
      !/from\s+['"]node:/.test(src) && !/require\s*\(\s*['"]node:/.test(src),
      `Violacao DEP-1 detectada em ${arq}`
    );
  }

  // Hookcheck 0 erros
  const hc = spawnSync(process.execPath, ['scripts/hookcheck.mjs', 'components'], {
    encoding: 'utf8',
  });
  assert.equal(hc.status, 0, hc.stderr || hc.stdout);
});
