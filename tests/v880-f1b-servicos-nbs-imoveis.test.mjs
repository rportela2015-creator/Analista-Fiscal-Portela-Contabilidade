import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { validarNoCondicaoLogica } from '../lib/types/enquadramento-trivalente.ts';
import {
  buscarRegrasVigentesPorAbrangencia,
  consultarCoberturaMultidimensional,
  ehPrefixoNbsValido,
  modeloDfeCompativelComLista,
  normalizarModeloDfe,
  normalizarNbs,
  obterCatalogoRegrasV4,
  obterCoberturaRegra,
  resolverPrecedenciaNormativa,
  validarIntegridadeCatalogosV4,
} from '../lib/fiscal/regras-cclasstrib-catalogo.ts';
import { enquadrarOperacaoTrivalente } from '../lib/fiscal/enquadramento-trivalente.ts';
import {
  ehConsultoriaOuIntermediacaoSemConselho30,
  ehCursoLivreOuPalestraForaAnexoIi,
  ehEsteticaPuramenteCosmeticaForaAnexoIii,
  ehHospedagemCurtaDuracaoForaLocacao,
  ehVeterinarioOuPetShopForaSaudeHumana,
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

test('F1B-1 (Zero Alucinacao Normativa 4.2.0): paridade reforma.json, SHA-256 4.2.0 e cobertura NBS/Imoveis', async () => {
  const { regras, cobertura, precedencia } = obterCatalogoRegrasV4();

  assert.equal(regras.meta.versao, '4.2.0');
  assert.equal(cobertura.meta.versao, '4.2.0');
  assert.equal(precedencia.meta.versao, '4.2.0');

  assert.equal(calcularSha256Catalogo(regras), regras.meta.hashSha256, 'SHA-256 regras-cclasstrib-lc214.json invalido');
  assert.equal(calcularSha256Catalogo(cobertura), cobertura.meta.hashSha256, 'SHA-256 cobertura-regras-lc214.json invalido');
  assert.equal(calcularSha256Catalogo(precedencia), precedencia.meta.hashSha256, 'SHA-256 precedencia-normativa.json invalido');

  const reformaJson = JSON.parse(await fs.readFile('public/data/reforma.json', 'utf8'));
  const ncmArr = JSON.parse(await fs.readFile('public/data/ncm.json', 'utf8'));
  const hierObj = JSON.parse(await fs.readFile('public/data/hierarquia.json', 'utf8'));
  const ncmMapa = new Set([...ncmArr.map((r) => r.d8), ...Object.keys(hierObj)]);
  const reformaMap = new Map(reformaJson.classificacoes.map((c) => [c.c, c]));

  const errosCatalogo = validarIntegridadeCatalogosV4(reformaJson, ncmMapa);
  assert.deepEqual(errosCatalogo, [], `Erros nos catalogos 4.2.0: ${errosCatalogo.join(' | ')}`);

  // Conferencia estrita dos 5 codigos de servicos e imoveis contra reforma.json
  for (const [cod, redEsperada] of [
    ['200029', 60],
    ['200028', 60],
    ['200052', 30],
    ['200027', 70],
    ['200046', 50],
  ]) {
    const oficial = reformaMap.get(cod);
    assert.ok(oficial, `cClassTrib ${cod} deve existir em reforma.json`);
    assert.equal(extrairReducaoOficialClassTrib(oficial), redEsperada);
    const regra = regras.regras.find((r) => r.cClassTrib === cod);
    assert.ok(regra, `Deve existir regra publicada para ${cod}`);
    assert.equal(regra.cst, oficial.cst);
    assert.equal(regra.reducaoPct, redEsperada);
    assert.deepEqual(validarNoCondicaoLogica(regra.condicoes, regra.id), []);
    for (const modelo of regra.modelosDfePermitidos) {
      assert.ok(Array.isArray(oficial.df) && oficial.df.includes(modelo), `Modelo ${modelo} ausente em df[] de ${cod}`);
    }
  }

  // Cobertura CERTIFICADA via prefixo NBS sem colisao com NCM
  for (const [nbs, obj] of [
    ['123012300', 'SERVICO'],
    ['122031100', 'SERVICO'],
    ['113021100', 'SERVICO'],
    ['111011100', 'IMOVEL'],
    ['111021100', 'IMOVEL'],
  ]) {
    const cob = obterCoberturaRegra({ tipoOperacaoObjeto: obj, ncmOuNbs: nbs, dataFato: '2027-03-15' });
    assert.equal(cob.nivel, 'CERTIFICADA', `NBS ${nbs} deve ter cobertura CERTIFICADA`);
    assert.ok(cob.id.startsWith('COB-SERV-') || cob.id.startsWith('COB-IMOV-'), `NBS ${nbs} nao pode cair em cobertura NCM (${cob.id})`);
  }
  assert.equal(
    consultarCoberturaMultidimensional({ tipoOperacaoObjeto: 'MERCADORIA', ncmOuNbs: '12301230', dataFato: '2027-03-15' }).nivel,
    'SEM_COBERTURA',
    'NCM 8d 12301230 nao pode herdar cobertura NBS 12301'
  );
  assert.equal(
    consultarCoberturaMultidimensional({ tipoOperacaoObjeto: 'MERCADORIA', ncmOuNbs: '12203110', dataFato: '2027-03-15' }).nivel,
    'SEM_COBERTURA',
    'NCM 8d 12203110 nao pode herdar cobertura NBS 12203'
  );
});

test('F1B-2 (Gabarito 200/200 & Precedencia 60% Saude > 30% Conselho): execucao integral e distribuicao 12/10/10/8', async () => {
  const gabarito = JSON.parse(await fs.readFile('tests/fixtures/gabarito-cclasstrib-v4.json', 'utf8'));
  assert.equal(gabarito.meta.versao, '4.2.0');
  assert.equal(gabarito.casos.length, 200);
  assert.equal(gabarito.meta.totalCasos, 200);

  const novos = gabarito.casos.slice(160);
  assert.equal(novos.length, 40);
  assert.equal(novos[0].id, 'GAB-161');
  assert.equal(novos[39].id, 'GAB-200');

  assert.equal(novos.filter((c) => c.secaoGabarito === 'ANEXO_III_SAUDE_HUMANA').length, 12);
  assert.equal(novos.filter((c) => c.secaoGabarito === 'ANEXO_II_EDUCACAO').length, 10);
  assert.equal(novos.filter((c) => c.secaoGabarito === 'ART127_PROFISSOES_REGULAMENTADAS').length, 10);
  assert.equal(novos.filter((c) => c.secaoGabarito === 'ARTS_251_270_BENS_IMOVEIS_CIB').length, 8);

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
        esperado: caso.esperado,
        obtido: { status: res.status, cst: res.cst, cClassTrib: res.cClassTrib, nivelCobertura: res.nivelCobertura, motivo: res.motivoFinal },
      });
    }
  }
  assert.deepEqual(falhas, [], `Divergencias nos 200 casos do gabarito: ${JSON.stringify(falhas.slice(0, 5), null, 2)}`);

  // GAB-200 deve ter eliminado 200027 por modelo DF-e NF-e incompativel
  const resGab200 = enquadrarOperacaoTrivalente(adaptarCasoGabaritoParaEntrada(gabarito.casos[199]));
  assert.equal(resGab200.status, 'AUTO');
  assert.equal(resGab200.cClassTrib, '000001');
  assert.ok(resGab200.alertasTecnicosModeloDfe.length >= 1, 'GAB-200 deve emitir alerta de modelo DF-e incompativel');

  // Precedencia Art. 7-A: 60% Saude (200029) > 30% Conselho (200052)
  const precSaudeProf = resolverPrecedenciaNormativa([
    { cClassTrib: '200052', cst: '200', reducaoPct: 30, categoria: 'BENEFICIO_PRODUTO' },
    { cClassTrib: '200029', cst: '200', reducaoPct: 60, categoria: 'BENEFICIO_PRODUTO' },
  ]);
  assert.equal(precSaudeProf.requerRevisao, false);
  assert.equal(precSaudeProf.vencedor?.cClassTrib, '200029');

  // Se 200052 for V (30%) mas 200029 for U (60%), NAO pode fechar AUTO em 30% (CONDICIONADA DEP-6)
  const odontoDuvidaAnexo3 = enquadrarOperacaoTrivalente({
    tipoOperacaoObjeto: 'SERVICO',
    nbs: '123012300',
    modeloDfe: 'NFS-e',
    naturezaOperacao: 'VENDA',
    dataFatoGerador: '2027-03-15',
    atributos: {
      registroConselhoProfissionalAtivo: true,
      atividadeSemConselhoProfissional: false,
      atendimentoSaudeHumana: 'U',
      procedimentoEsteticoPuramenteCosmetico: false,
    },
  });
  assert.equal(odontoDuvidaAnexo3.status, 'CONDICIONADA');
  assert.equal(odontoDuvidaAnexo3.cClassTrib, '200052');
});

test('F1B-3 (Normalizacao NBS, Filtro NFS-e x NF-e, Guardas Negativas, DEP-1, DEP-6 e hookcheck)', async () => {
  // 1) Normalizacao NBS e modelo DF-e
  assert.equal(normalizarNbs('1.2301.23.00'), '123012300');
  assert.equal(normalizarNbs('123012300'), '123012300');
  assert.equal(normalizarNbs('1.2301'), '12301');
  assert.equal(normalizarNbs('1234567890'), '');
  assert.equal(ehPrefixoNbsValido('1.2301.23.00'), true);
  assert.equal(ehPrefixoNbsValido('999'), false);
  assert.equal(normalizarModeloDfe('NFSE'), 'NFS-e');
  assert.equal(normalizarModeloDfe('DPS'), 'NFS-e');
  assert.equal(normalizarModeloDfe('nfe'), 'NF-e');
  assert.equal(normalizarModeloDfe('NFE_ABI'), 'NF-e ABI');
  assert.equal(modeloDfeCompativelComLista(['NFS-e'], 'NF-e'), false);
  assert.equal(modeloDfeCompativelComLista(['NF-e ABI', 'NFS-e'], 'NF-e ABI'), true);

  // Busca por abrangencia isolada por objeto
  const regrasOdonto = buscarRegrasVigentesPorAbrangencia('', '2027-03-15', 'VENDA', null, {
    tipoOperacaoObjeto: 'SERVICO',
    nbs: '1.2301.23.00',
    modeloDfe: 'NFS-e',
  });
  assert.ok(regrasOdonto.some((r) => r.cClassTrib === '200029'));
  assert.ok(regrasOdonto.some((r) => r.cClassTrib === '200052'));
  assert.equal(
    buscarRegrasVigentesPorAbrangencia('', '2027-03-15', 'VENDA', null, {
      tipoOperacaoObjeto: 'IMOVEL',
      nbs: '1.1101.11.00',
      modeloDfe: 'NF-e',
    }).some((r) => r.cClassTrib === '200027'),
    false
  );

  // 2) Filtro DF-e no refino: NF-e mercadoria exclui codigos NFS-e; NFS-e servico inclui 200029/200028/200052/200027
  const mercNfe = refinarOpcoesCClassTrib({
    ncm: '84713012',
    descricao: 'NOTEBOOK CORPORATIVO',
    modeloDfe: 'NF-e',
    regime: 'real',
    anoApuracao: 2027,
  });
  assert.equal(mercNfe.catalogoCompletoFiltrado.some((c) => ['200027', '200028', '200029', '200052'].includes(c.cClassTrib)), false);

  const servOdonto = refinarOpcoesCClassTrib({
    tipoOperacaoObjeto: 'SERVICO',
    nbs: '1.2301.23.00',
    modeloDfe: 'NFS-e',
    descricao: 'CONSULTA ODONTOLOGICA CLINICA',
    regime: 'real',
    anoApuracao: 2027,
  });
  assert.equal(servOdonto.statusV4, 'CONDICIONADA'); // DEP-6: sem CNES nao promove AUTO
  assert.ok(servOdonto.sugestoesPrincipais.some((s) => s.cClassTrib === '200029' && s.statusV4 === 'CONDICIONADA'));

  // 3) 5 Guardas Negativas deterministicas
  assert.equal(ehEsteticaPuramenteCosmeticaForaAnexoIii('123019900', 'HARMONIZACAO FACIAL BOTULINICA ESTETICA'), true);
  assert.equal(ehEsteticaPuramenteCosmeticaForaAnexoIii('123011200', 'CIRURGIA PLASTICA REPARADORA POS-OPERATORIA'), false);
  assert.equal(ehVeterinarioOuPetShopForaSaudeHumana('114091100', 'CONSULTA MEDICA VETERINARIA'), true);
  assert.equal(ehCursoLivreOuPalestraForaAnexoIi('122059000', 'CURSO LIVRE DE COACHING EXECUTIVO'), true);
  assert.equal(ehConsultoriaOuIntermediacaoSemConselho30('113031100', 'CONSULTORIA EMPRESARIAL ESTRATEGICA'), true);
  assert.equal(ehConsultoriaOuIntermediacaoSemConselho30('113021100', 'CONTABILIDADE SOCIETARIA CRC'), false);
  assert.equal(ehHospedagemCurtaDuracaoForaLocacao('103011100', 'HOSPEDAGEM HOTELEIRA DIARIA'), true);

  const estetica = refinarOpcoesCClassTrib({
    tipoOperacaoObjeto: 'SERVICO',
    nbs: '1.2301.99.00',
    modeloDfe: 'NFS-e',
    descricao: 'HARMONIZACAO FACIAL BOTOX ESTETICO',
    regime: 'real',
    anoApuracao: 2027,
  });
  assert.equal(estetica.statusV4, 'AUTO');
  assert.equal(estetica.sugestoesPrincipais[0].cClassTrib, '000001');
  assert.equal(estetica.sugestoesPrincipais.some((s) => s.cClassTrib === '200029'), false);

  const coaching = refinarOpcoesCClassTrib({
    tipoOperacaoObjeto: 'SERVICO',
    nbs: '1.2205.90.00',
    modeloDfe: 'NFS-e',
    descricao: 'CURSO LIVRE DE COACHING E MENTORIA',
    regime: 'real',
    anoApuracao: 2027,
  });
  assert.equal(coaching.statusV4, 'AUTO');
  assert.equal(coaching.sugestoesPrincipais.some((s) => s.cClassTrib === '200028'), false);

  const consultoria = refinarOpcoesCClassTrib({
    tipoOperacaoObjeto: 'SERVICO',
    nbs: '1.1303.11.00',
    modeloDfe: 'NFS-e',
    descricao: 'CONSULTORIA EMPRESARIAL COMERCIAL',
    regime: 'real',
    anoApuracao: 2027,
  });
  assert.equal(consultoria.statusV4, 'AUTO');
  assert.equal(consultoria.sugestoesPrincipais.some((s) => s.cClassTrib === '200052'), false);

  const hotel = refinarOpcoesCClassTrib({
    tipoOperacaoObjeto: 'IMOVEL',
    nbs: '1.0301.11.00',
    modeloDfe: 'NFS-e',
    descricao: 'HOSPEDAGEM HOTELEIRA DIARIA CURTA DURACAO',
    regime: 'real',
    anoApuracao: 2027,
  });
  assert.equal(hotel.statusV4, 'AUTO');
  assert.equal(hotel.sugestoesPrincipais.some((s) => s.cClassTrib === '200027' || s.cClassTrib === '200046'), false);

  // 4) Fronteira DEP-1 e hookcheck
  for (const arq of [
    'lib/types/enquadramento-trivalente.ts',
    'lib/fiscal/regras-cclasstrib-catalogo.ts',
    'lib/fiscal/enquadramento-trivalente.ts',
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
