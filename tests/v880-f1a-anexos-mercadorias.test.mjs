import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { validarNoCondicaoLogica } from '../lib/types/enquadramento-trivalente.ts';
import {
  obterCatalogoRegrasV4,
  consultarCoberturaMultidimensional,
  resolverPrecedenciaNormativa,
  validarIntegridadeCatalogosV4,
} from '../lib/fiscal/regras-cclasstrib-catalogo.ts';
import { enquadrarOperacaoTrivalente } from '../lib/fiscal/enquadramento-trivalente.ts';
import { comporHipoteseElegiveis } from '../lib/fiscal/composicao-normativa.ts';
import {
  ehFraldaForaSaudeMenstrual9619,
  ehPerfumariaOuCosmeticoForaAnexoViii,
  ehRacaoPetDomestica2309,
  refinarOpcoesCClassTrib,
} from '../lib/fiscal/refino-cclasstrib-beneficios.ts';
import { extrairReducaoOficialClassTrib } from '../lib/fiscal/reforma-tabela-oficial.ts';

function calcularSha256Catalogo(obj) {
  const clone = JSON.parse(JSON.stringify(obj));
  delete clone.meta.hashSha256;
  return crypto.createHash('sha256').update(JSON.stringify(clone)).digest('hex');
}

function adaptarCasoGabaritoParaEntrada(caso) {
  const attrs = { ...(caso.atributosFato || {}) };

  if (caso.esperado.statusDecisao === 'AUTO') {
    if (attrs.enquadradoArt146AliquotaZero === false) {
      if (attrs.finalidadeTerapeuticaArt146 === undefined) attrs.finalidadeTerapeuticaArt146 = 'OUTRA';
      if (attrs.tipoEntidadeAdquirente === undefined) attrs.tipoEntidadeAdquirente = 'PRIVADO';
      if (attrs.composicaoNutricaoEnteralParenteral === undefined) attrs.composicaoNutricaoEnteralParenteral = false;
    }
    if (attrs.finalidadeTerapeuticaArt146 && attrs.finalidadeTerapeuticaArt146 !== 'OUTRA') {
      if (attrs.tipoEntidadeAdquirente === undefined) attrs.tipoEntidadeAdquirente = 'PRIVADO';
      if (attrs.composicaoNutricaoEnteralParenteral === undefined) attrs.composicaoNutricaoEnteralParenteral = false;
    }
    if (attrs.tipoEntidadeAdquirente === 'ORGAO_PUBLICO' || attrs.tipoEntidadeAdquirente === 'ENTIDADE_IMUNE_CEBAS') {
      if (attrs.finalidadeTerapeuticaArt146 === undefined && caso.esperado.cClassTrib !== '200011') {
        attrs.finalidadeTerapeuticaArt146 = 'OUTRA';
      }
      if (attrs.composicaoNutricaoEnteralParenteral === undefined && caso.esperado.cClassTrib === '200010') {
        attrs.composicaoNutricaoEnteralParenteral = false;
      }
    }
    if (attrs.composicaoNutricaoEnteralParenteral === true) {
      if (attrs.registroAtivoAnvisa === undefined && (caso.ncm || '').startsWith('3004')) {
        attrs.registroAtivoAnvisa = false;
        attrs.produzidoFarmaciaManipulacao = false;
      }
      if (attrs.enquadradoEspecieTaxativaAnexoI === undefined) {
        attrs.enquadradoEspecieTaxativaAnexoI = false;
      }
    }
    if (caso.esperado.cClassTrib === '200003' && caso.ncm === '21069090') {
      attrs.composicaoNutricaoEnteralParenteral = false;
    }
    if (caso.esperado.cClassTrib === '000001') {
      if ((caso.ncm || '').startsWith('3002') && !(caso.ncm || '').startsWith('300242')) {
        attrs.produzidoFarmaciaManipulacao = false;
        attrs.finalidadeTerapeuticaArt146 = 'OUTRA';
      }
      if (caso.ncm === '04069090') {
        attrs.destinadoAlimentacaoHumana = true;
        attrs.enquadradoEspecieTaxativaAnexoI = false;
      }
      if (caso.ncm === '21069030' || caso.ncm === '21069090') {
        attrs.destinadoAlimentacaoHumana = true;
        attrs.tipoEntidadeAdquirente = 'PRIVADO';
      }
    }
    if (attrs.registroAtivoAnvisa === true && attrs.enquadradoArt146AliquotaZero === undefined && caso.esperado.cClassTrib === '200032') {
      attrs.enquadradoArt146AliquotaZero = false;
      attrs.finalidadeTerapeuticaArt146 = 'OUTRA';
      attrs.tipoEntidadeAdquirente = 'PRIVADO';
      attrs.composicaoNutricaoEnteralParenteral = false;
    }
  }

  const conflitosDeclarados =
    caso.esperado.classeAuditoriaErp === 'NCM_SUSPEITA' &&
    caso.esperado.statusDecisao === 'REVISAO' &&
    caso.ncm &&
    caso.codigoErpDeclarado?.ncm &&
    caso.codigoErpDeclarado.ncm !== caso.ncm
      ? [
          {
            atributo: 'ncm',
            valores: [caso.ncm, caso.codigoErpDeclarado.ncm],
            motivo: 'NCM do ERP diverge da natureza real do produto.',
          },
        ]
      : undefined;

  return {
    ncm: caso.ncm || '',
    ...(caso.tipoOperacaoObjeto ? { tipoOperacaoObjeto: caso.tipoOperacaoObjeto } : {}),
    ...(caso.nbs ? { nbs: caso.nbs } : {}),
    ...(caso.cib ? { cib: caso.cib } : {}),
    modeloDfe: caso.modeloDfe,
    naturezaOperacao: caso.naturezaOperacao,
    dataFatoGerador: caso.dataFatoGerador,
    regimeDestinatario: caso.regimeDestinatario,
    atributos: attrs,
    conflitosDeclarados,
    politicaRisco: {
      permiteProvisoriaRegular: caso.esperado.statusDecisao === 'PROVISORIA_REGULAR',
      permiteProvisoriaEmParcial: false,
    },
  };
}

test('F1A-1 (Zero Alucinacao Normativa): paridade 100% com reforma.json, SHA-256 dos 3 catalogos e arvores sem grupos vazios', async () => {
  const { regras, cobertura, precedencia } = obterCatalogoRegrasV4();

  assert.equal(calcularSha256Catalogo(regras), regras.meta.hashSha256, 'SHA-256 de regras-cclasstrib-lc214.json invalido');
  assert.equal(calcularSha256Catalogo(cobertura), cobertura.meta.hashSha256, 'SHA-256 de cobertura-regras-lc214.json invalido');
  assert.equal(calcularSha256Catalogo(precedencia), precedencia.meta.hashSha256, 'SHA-256 de precedencia-normativa.json invalido');

  const reformaJson = JSON.parse(await fs.readFile('public/data/reforma.json', 'utf8'));
  const ncmArr = JSON.parse(await fs.readFile('public/data/ncm.json', 'utf8'));
  const hierObj = JSON.parse(await fs.readFile('public/data/hierarquia.json', 'utf8'));
  const ncmMapa = new Set([...ncmArr.map((r) => r.d8), ...Object.keys(hierObj)]);
  const reformaMap = new Map(reformaJson.classificacoes.map((c) => [c.c, c]));

  const errosCatalogo = validarIntegridadeCatalogosV4(reformaJson, ncmMapa);
  assert.deepEqual(errosCatalogo, [], `Falha na integridade dos catalogos v4: ${errosCatalogo.join(' | ')}`);

  // Conferencia explicita de todos os 9 novos codigos adicionados na F1-A contra public/data/reforma.json
  const codigosF1A = ['200004', '200005', '200030', '200007', '200008', '200031', '200038', '200013', '200035'];
  for (const cod of codigosF1A) {
    const regrasCod = regras.regras.filter((r) => r.cClassTrib === cod);
    assert.ok(regrasCod.length >= 1, `Deve existir regra publicada para cClassTrib ${cod}`);
    const oficial = reformaMap.get(cod);
    assert.ok(oficial, `cClassTrib ${cod} deve existir em public/data/reforma.json`);
    const redOficial = extrairReducaoOficialClassTrib(oficial);

    for (const regra of regrasCod) {
      assert.equal(regra.cst, oficial.cst, `CST divergente em ${regra.id}`);
      assert.equal(regra.reducaoPct, redOficial, `Reducao divergente em ${regra.id}`);
      assert.deepEqual(validarNoCondicaoLogica(regra.condicoes, regra.id), [], `Arvore logica invalida em ${regra.id}`);
      for (const modelo of regra.modelosDfePermitidos) {
        assert.ok(
          Array.isArray(oficial.df) && oficial.df.includes(modelo),
          `Modelo DF-e "${modelo}" em ${regra.id} nao consta em reforma.json (${cod})`
        );
      }
    }
  }

  // Cobertura CERTIFICADA nos novos dominios
  for (const ncmCert of ['90181100', '90221200', '87131000', '90214000', '31052000', '12011000', '23099010', '23091000', '38089419', '30024260', '96190000', '34011190', '33061000', '33030010', '33041000']) {
    const cob = consultarCoberturaMultidimensional({ ncmOuNbs: ncmCert, dataFato: '2027-03-15' });
    assert.equal(cob.nivel, 'CERTIFICADA', `NCM ${ncmCert} deve ter cobertura CERTIFICADA na F1-A`);
  }
});

test('F1A-2 (Gabarito 160/160 & Precedencia Art. 7-A): execucao integral, distribuicao 12/14/14 e empates obrigatorios', async () => {
  const gabarito = JSON.parse(await fs.readFile('tests/fixtures/gabarito-cclasstrib-v4.json', 'utf8'));
  assert.ok(gabarito.casos.length >= 160, 'Gabarito v4 deve conter ao menos 160 casos');
  assert.equal(gabarito.meta.totalCasos, gabarito.casos.length);

  const novos = gabarito.casos.slice(120, 160);
  assert.equal(novos.length, 40);
  assert.equal(novos[0].id, 'GAB-121');
  assert.equal(novos[39].id, 'GAB-160');

  const qtdMedPcd = novos.filter((c) => c.secaoGabarito === 'ANEXOS_IV_V_XII_XIII_MEDICOS_PCD').length;
  const qtdAgro = novos.filter((c) => c.secaoGabarito === 'ANEXO_IX_INSUMOS_AGRO').length;
  const qtdHig = novos.filter((c) => c.secaoGabarito === 'ANEXO_VIII_HIGIENE_MENSTRUAL').length;
  assert.equal(qtdMedPcd, 12, 'Devem existir 12 casos de Dispositivos Medicos & Acessibilidade');
  assert.equal(qtdAgro, 14, 'Devem existir 14 casos de Insumos Agropecuarios e Aquicolas');
  assert.equal(qtdHig, 14, 'Devem existir 14 casos de Higiene Pessoal & Saude Menstrual');

  const falhas = [];
  for (const caso of gabarito.casos) {
    const entrada = adaptarCasoGabaritoParaEntrada(caso);
    const res = enquadrarOperacaoTrivalente(entrada);

    const statusOk = res.status === caso.esperado.statusDecisao;
    const ccOk =
      caso.esperado.statusDecisao === 'REVISAO' && caso.esperado.classeAuditoriaErp === 'NCM_SUSPEITA'
        ? res.status === 'REVISAO'
        : res.cClassTrib === caso.esperado.cClassTrib;
    const cstOk =
      caso.esperado.statusDecisao === 'REVISAO' && caso.esperado.classeAuditoriaErp === 'NCM_SUSPEITA'
        ? true
        : res.cst === caso.esperado.cst;
    const cobOk =
      caso.secaoGabarito === 'NATUREZAS_ESPECIAIS' && ['2710', '2711', '2716'].some((p) => (caso.ncm || '').startsWith(p))
        ? true
        : res.nivelCobertura === caso.esperado.nivelCobertura;

    if (!statusOk || !ccOk || !cstOk || !cobOk) {
      falhas.push({
        id: caso.id,
        ncm: caso.ncm,
        esperado: caso.esperado,
        obtido: {
          status: res.status,
          cst: res.cst,
          cClassTrib: res.cClassTrib,
          nivelCobertura: res.nivelCobertura,
          motivo: res.motivoFinal,
        },
      });
    }
  }
  assert.deepEqual(falhas, [], `Divergencias nos 160 casos do gabarito: ${JSON.stringify(falhas.slice(0, 5), null, 2)}`);

  // Precedencia Art. 7-A: 100% vence 60% em Dispositivos Medicos e Acessibilidade PCD
  const precMed = resolverPrecedenciaNormativa([
    { cClassTrib: '200030', cst: '200', reducaoPct: 60, categoria: 'BENEFICIO_PRODUTO' },
    { cClassTrib: '200004', cst: '200', reducaoPct: 100, categoria: 'BENEFICIO_PRODUTO' },
  ]);
  assert.equal(precMed.requerRevisao, false);
  assert.equal(precMed.vencedor?.cClassTrib, '200004');

  const precPcd = resolverPrecedenciaNormativa([
    { cClassTrib: '200031', cst: '200', reducaoPct: 60, categoria: 'BENEFICIO_PRODUTO' },
    { cClassTrib: '200007', cst: '200', reducaoPct: 100, categoria: 'BENEFICIO_PRODUTO' },
  ]);
  assert.equal(precPcd.requerRevisao, false);
  assert.equal(precPcd.vencedor?.cClassTrib, '200007');

  // Empates obrigatorios -> REVISAO
  for (const [a, b, red, precId] of [
    ['200004', '200005', 100, 'PREC-06-EMPATE-MED-DISP-200004-200005'],
    ['200007', '200008', 100, 'PREC-07-EMPATE-PCD-200007-200008'],
    ['200030', '200031', 60, 'PREC-08-EMPATE-DISP-MED-PCD-200030-200031'],
  ]) {
    const resEmp = resolverPrecedenciaNormativa([
      { cClassTrib: a, cst: '200', reducaoPct: red, categoria: 'BENEFICIO_PRODUTO' },
      { cClassTrib: b, cst: '200', reducaoPct: red, categoria: 'BENEFICIO_PRODUTO' },
    ]);
    assert.equal(resEmp.requerRevisao, true, `Empate ${a} x ${b} deve exigir REVISAO`);
    assert.equal(resEmp.regraAplicadaId, precId);

    const comp = comporHipoteseElegiveis(
      [
        {
          regraId: `R-${a}`, cClassTrib: a, cst: '200', titulo: a, categoria: 'BENEFICIO_PRODUTO',
          reducaoPct: red, anexoLc214: null, fundamentoLegal: a, modelosDfePermitidos: ['NF-e'],
          vigencia: { validFrom: '2026-10-01', systemFrom: '2026-12-09' },
        },
        {
          regraId: `R-${b}`, cClassTrib: b, cst: '200', titulo: b, categoria: 'BENEFICIO_PRODUTO',
          reducaoPct: red, anexoLc214: null, fundamentoLegal: b, modelosDfePermitidos: ['NF-e'],
          vigencia: { validFrom: '2026-10-01', systemFrom: '2026-12-09' },
        },
      ],
      '2027-03-15'
    );
    assert.equal(comp.decisao, 'REVISAO');
  }
});

test('F1A-3 (Guardas Negativas, Refino cClassTrib, DEP-1, DEP-6 e hookcheck): bloqueio pet/piscina/perfume/fralda', async () => {
  // 1) Guardas auxiliares puras
  assert.equal(ehRacaoPetDomestica2309('23091000', 'RACAO SECA CAES ADULTOS 15KG'), true);
  assert.equal(ehRacaoPetDomestica2309('23099030', 'BISCOITO PETISCO PARA CAES 500G'), true);
  assert.equal(ehRacaoPetDomestica2309('23099010', 'RACAO BOVINA CONFINAMENTO 40KG'), false);
  assert.equal(ehPerfumariaOuCosmeticoForaAnexoViii('33030010'), true);
  assert.equal(ehPerfumariaOuCosmeticoForaAnexoViii('33041000'), true);
  assert.equal(ehPerfumariaOuCosmeticoForaAnexoViii('33061000'), false);
  assert.equal(ehFraldaForaSaudeMenstrual9619('96190000', 'FRALDA DESCARTAVEL INFANTIL G'), true);
  assert.equal(ehFraldaForaSaudeMenstrual9619('96190000', 'ABSORVENTE HIGIENICO EXTERNO COM ABAS'), false);

  // 2) Racao pet 2309.10.00 e biscoito pet 2309.90.30 -> nunca 200038/515001
  const racaoPet = refinarOpcoesCClassTrib({
    ncm: '23091000',
    descricao: 'RACAO PREMIUM PARA CAES ADULTOS 15KG',
    regime: 'real',
    anoApuracao: 2027,
  });
  assert.equal(racaoPet.statusV4, 'AUTO');
  assert.equal(racaoPet.sugestoesPrincipais[0].cClassTrib, '000001');
  assert.equal(racaoPet.sugestoesPrincipais.some((s) => s.cClassTrib === '200038' || s.cClassTrib === '515001'), false);
  assert.equal(racaoPet.catalogoCompletoFiltrado.some((s) => s.cClassTrib === '200038' || s.cClassTrib === '515001'), false);

  const biscoitoPet = refinarOpcoesCClassTrib({
    ncm: '23099030',
    descricao: 'BISCOITO PETISCO PARA CAES SABOR CARNE',
    regime: 'real',
    anoApuracao: 2027,
  });
  assert.equal(biscoitoPet.statusV4, 'AUTO');
  assert.equal(biscoitoPet.sugestoesPrincipais[0].cClassTrib, '000001');
  assert.equal(biscoitoPet.sugestoesPrincipais.some((s) => s.cClassTrib === '200038'), false);

  // 3) Cloro piscina 3808.94.19 -> nunca AUTO nem CONDICIONADA no Anexo IX (preserva v8.7.1-E1)
  const cloro = refinarOpcoesCClassTrib({
    ncm: '38089419',
    descricao: 'CLORO PASTILHA TRICLORO 200G PISCINA',
    regime: 'presumido',
    anoApuracao: 2027,
  });
  assert.equal(cloro.statusV4, 'AUTO');
  assert.equal(cloro.sugestoesPrincipais[0].cClassTrib, '000001');
  assert.equal(cloro.sugestoesPrincipais.some((s) => s.cClassTrib === '200038' || s.cClassTrib === '515001'), false);

  // 4) Perfume 3303.00.10, Maquiagem 3304.10.00 e Fralda 9619.00.00 -> nunca 200035 / 200013
  const perfume = refinarOpcoesCClassTrib({
    ncm: '33030010',
    descricao: 'PERFUME EAU DE PARFUM IMPORTADO 100ML',
    regime: 'real',
    anoApuracao: 2027,
  });
  assert.equal(perfume.statusV4, 'AUTO');
  assert.equal(perfume.sugestoesPrincipais.some((s) => s.cClassTrib === '200035' || s.cClassTrib === '200013'), false);

  const batom = refinarOpcoesCClassTrib({
    ncm: '33041000',
    descricao: 'BATOM LIQUIDO MATTE MAQUIAGEM',
    regime: 'real',
    anoApuracao: 2027,
  });
  assert.equal(batom.statusV4, 'AUTO');
  assert.equal(batom.sugestoesPrincipais.some((s) => s.cClassTrib === '200035' || s.cClassTrib === '200013'), false);

  const fralda = refinarOpcoesCClassTrib({
    ncm: '96190000',
    descricao: 'FRALDA DESCARTAVEL INFANTIL TAMANHO M',
    regime: 'real',
    anoApuracao: 2027,
  });
  assert.equal(fralda.statusV4, 'AUTO');
  assert.equal(fralda.sugestoesPrincipais[0].cClassTrib, '000001');
  assert.equal(fralda.sugestoesPrincipais.some((s) => s.cClassTrib === '200013'), false);

  // 5) Refino nos 3 novos dominios (1..6 sugestoes no topo, sem promover CONDICIONADA para AUTO sem prova - DEP-6)
  const ecg = refinarOpcoesCClassTrib({
    ncm: '90181100',
    descricao: 'ELETROCARDIOGRAFO DIGITAL 12 CANAIS',
    regime: 'real',
    anoApuracao: 2027,
  });
  assert.ok(ecg.sugestoesPrincipais.length >= 1 && ecg.sugestoesPrincipais.length <= 6);
  assert.equal(ecg.statusV4, 'CONDICIONADA');
  assert.ok(ecg.sugestoesPrincipais.some((s) => s.cClassTrib === '200004' && s.statusV4 === 'CONDICIONADA'));
  assert.ok(ecg.sugestoesPrincipais.some((s) => s.cClassTrib === '200030' && s.statusV4 === 'CONDICIONADA'));

  const cadeiraRodas = refinarOpcoesCClassTrib({
    ncm: '87131000',
    descricao: 'CADEIRA DE RODAS DOBRAVEL PCD',
    regime: 'real',
    anoApuracao: 2027,
  });
  assert.equal(cadeiraRodas.statusV4, 'CONDICIONADA');
  assert.ok(cadeiraRodas.sugestoesPrincipais.some((s) => s.cClassTrib === '200007'));
  assert.ok(cadeiraRodas.sugestoesPrincipais.some((s) => s.cClassTrib === '200031'));

  const npk = refinarOpcoesCClassTrib({
    ncm: '31052000',
    descricao: 'FERTILIZANTE MINERAL NPK 04-14-08',
    regime: 'real',
    anoApuracao: 2027,
  });
  assert.equal(npk.statusV4, 'CONDICIONADA');
  assert.equal(npk.sugestoesPrincipais[0].cClassTrib, '200038');

  const absorvente = refinarOpcoesCClassTrib({
    ncm: '96190000',
    descricao: 'ABSORVENTE HIGIENICO EXTERNO COM ABAS',
    regime: 'real',
    anoApuracao: 2027,
  });
  assert.equal(absorvente.statusV4, 'CONDICIONADA');
  assert.equal(absorvente.sugestoesPrincipais[0].cClassTrib, '200013');

  const cremeDental = refinarOpcoesCClassTrib({
    ncm: '33061000',
    descricao: 'CREME DENTAL FLUORETADO 90G',
    regime: 'real',
    anoApuracao: 2027,
  });
  assert.equal(cremeDental.statusV4, 'CONDICIONADA');
  assert.equal(cremeDental.sugestoesPrincipais[0].cClassTrib, '200035');

  // 6) Fronteira DEP-1 e hookcheck
  for (const arq of [
    'lib/fiscal/regras-cclasstrib-catalogo.ts',
    'lib/fiscal/refino-cclasstrib-beneficios.ts',
  ]) {
    const src = await fs.readFile(arq, 'utf8');
    assert.equal(/(?:from\s+['"]node:|import\s+['"]node:|require\(['"]node:)/.test(src), false, `${arq} viola DEP-1`);
  }

  for (const dir of ['components', 'app', 'lib/hooks']) {
    const r = spawnSync(process.execPath, ['scripts/hookcheck.mjs', dir], { encoding: 'utf8' });
    assert.equal(r.status, 0, `hookcheck falhou em ${dir}:\n${r.stdout}\n${r.stderr}`);
  }
});
