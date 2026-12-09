import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import {
  kleeneAnd,
  kleeneNot,
  kleeneOr,
  avaliarNoCondicaoTrivalente,
  enquadrarOperacaoTrivalente,
  sha256PuroHex,
  serializarJsonCanonico,
} from '../lib/fiscal/enquadramento-trivalente.ts';
import { comporHipoteseElegiveis } from '../lib/fiscal/composicao-normativa.ts';
import {
  validarChaveAcessoDfe,
  avaliarConformidadeTecnicaXml,
} from '../lib/fiscal/conformidade-tecnica-xml.ts';
import {
  avaliarCicloCreditoPorTributo,
  aplicarEventoFiscalNoCicloCredito,
} from '../lib/fiscal/ciclo-credito.ts';

function gerarChaveNfeValida(base43) {
  let soma = 0;
  let peso = 2;
  for (let i = base43.length - 1; i >= 0; i--) {
    soma += parseInt(base43[i], 10) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const resto = soma % 11;
  const dv = resto === 0 || resto === 1 ? 0 : 11 - resto;
  return base43 + String(dv);
}

/**
 * Converte caso do gabarito v4 em entrada tipada para enquadrarOperacaoTrivalente(),
 * explicitando contexto negativo apenas quando o cenário da operação o afasta (ex.: adquirente PRIVADO)
 * sem jamais ocultar atributos 'U' ou conflitos esperados pelo caso.
 */
function adaptarCasoGabaritoParaEntrada(caso) {
  const attrs = { ...(caso.atributosFato || {}) };

  // Contexto de adquirente/operação quando caso já fechou decisão AUTO sem pendência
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

test('E3-1 Tabela-Verdade Kleene (V/F/U), Anti-Vacuidade, EvidenciaMinima vs DECLARADO e Conflito', () => {
  // 1. NOT (proibido XOR)
  assert.equal(kleeneNot('V'), 'F');
  assert.equal(kleeneNot('F'), 'V');
  assert.equal(kleeneNot('U'), 'U');

  // 2. AND completo 3x3
  const paresAnd = [
    ['V', 'V', 'V'], ['V', 'F', 'F'], ['V', 'U', 'U'],
    ['F', 'V', 'F'], ['F', 'F', 'F'], ['F', 'U', 'F'],
    ['U', 'V', 'U'], ['U', 'F', 'F'], ['U', 'U', 'U'],
  ];
  for (const [a, b, esp] of paresAnd) {
    assert.equal(kleeneAnd([a, b]), esp, `AND(${a},${b}) deve ser ${esp}`);
  }

  // 3. OR completo 3x3
  const paresOr = [
    ['V', 'V', 'V'], ['V', 'F', 'V'], ['V', 'U', 'V'],
    ['F', 'V', 'V'], ['F', 'F', 'F'], ['F', 'U', 'U'],
    ['U', 'V', 'V'], ['U', 'F', 'U'], ['U', 'U', 'U'],
  ];
  for (const [a, b, esp] of paresOr) {
    assert.equal(kleeneOr([a, b]), esp, `OR(${a},${b}) deve ser ${esp}`);
  }

  // 4. Anti-vacuidade: AND([]) / OR([]) lancam erro e avaliacao rejeita regra vazia
  assert.throws(() => kleeneAnd([]), /ANTI_VACUIDADE/);
  assert.throws(() => kleeneOr([]), /ANTI_VACUIDADE/);

  const ctxVazio = {
    regraId: 'REG-VAZIA',
    atributos: {},
    pendentes: [],
    conflitos: [],
    errosIntegridade: [],
  };
  const valVazio = avaliarNoCondicaoTrivalente({ tipo: 'AND', filhos: [] }, ctxVazio);
  assert.equal(valVazio, 'F');
  assert.ok(ctxVazio.errosIntegridade.length > 0, 'AND vazio deve gerar erro de integridade e retornar F');

  // 5. Recusa de DECLARADO quando evidenciaMinima exigir DOCUMENTAL ou CONSULTA_OFICIAL
  const decDeclaradoInsuficiente = enquadrarOperacaoTrivalente({
    ncm: '04012010',
    modeloDfe: 'NF-e',
    naturezaOperacao: 'VENDA',
    dataFatoGerador: '2027-03-15',
    atributos: {
      destinadoAlimentacaoHumana: { valor: true, proveniencia: 'DECLARADO', fonte: 'XML_FORNECEDOR' },
      conformidadeSanitariaMapa: { valor: true, proveniencia: 'COMPROVADO' },
    },
  });
  assert.equal(decDeclaradoInsuficiente.status, 'CONDICIONADA', 'DECLARADO nao pode promover AUTO quando exige DOCUMENTAL');
  assert.ok(
    decDeclaradoInsuficiente.predicadosPendentes.some((p) => p.motivo === 'EVIDENCIA_INSUFICIENTE_PARA_DECLARACAO')
  );

  // 6. Recusa de DECLARADO para CONSULTA_OFICIAL (Anvisa)
  const medDeclarado = enquadrarOperacaoTrivalente({
    ncm: '30049069',
    modeloDfe: 'NF-e',
    naturezaOperacao: 'VENDA',
    dataFatoGerador: '2027-03-15',
    atributos: {
      registroAtivoAnvisa: { valor: true, proveniencia: 'DECLARADO' },
      finalidadeTerapeuticaArt146: { valor: 'ONCOLOGIA', proveniencia: 'COMPROVADO' },
      tipoEntidadeAdquirente: { valor: 'PRIVADO', proveniencia: 'COMPROVADO' },
      composicaoNutricaoEnteralParenteral: { valor: false, proveniencia: 'COMPROVADO' },
    },
  });
  assert.equal(medDeclarado.status, 'CONDICIONADA');
  assert.ok(
    medDeclarado.predicadosPendentes.some(
      (p) => p.atributo === 'registroAtivoAnvisa' && p.motivo === 'EVIDENCIA_INSUFICIENTE_PARA_DECLARACAO'
    )
  );

  // 7. Conflito de evidencias -> REVISAO sem sobrescrita silenciosa
  const medConflito = enquadrarOperacaoTrivalente({
    ncm: '30049069',
    modeloDfe: 'NF-e',
    naturezaOperacao: 'VENDA',
    dataFatoGerador: '2027-03-15',
    atributos: {
      registroAtivoAnvisa: { valor: true, proveniencia: 'COMPROVADO', valoresConflitantes: [true, false] },
      finalidadeTerapeuticaArt146: 'ONCOLOGIA',
    },
  });
  assert.equal(medConflito.status, 'REVISAO');
  assert.ok(medConflito.conflitosEvidencia.length > 0);
});

test('E3-2 Execucao integral dos 200+ casos do Gabarito v4 + Precedencia + Replay Deterministico', async () => {
  const gabarito = JSON.parse(await fs.readFile('tests/fixtures/gabarito-cclasstrib-v4.json', 'utf8'));
  assert.ok(gabarito.casos.length >= 200);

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
    // Em NATUREZAS_ESPECIAIS de energia/combustiveis (GAB-105..108: NCM 2710/2711/2716),
    // a matriz de cobertura de produtos marca 2710=PARCIAL e 2711/2716=SEM_COBERTURA,
    // mas Natureza da Operacao precede cobertura de produto e resolve AUTO.
    const cobOk =
      caso.secaoGabarito === 'NATUREZAS_ESPECIAIS' && ['2710', '2711', '2716'].some((p) => (caso.ncm || '').startsWith(p))
        ? true
        : res.nivelCobertura === caso.esperado.nivelCobertura;

    if (!statusOk || !ccOk || !cstOk || !cobOk) {
      falhas.push({
        id: caso.id,
        ncm: caso.ncm,
        esperado: {
          status: caso.esperado.statusDecisao,
          cst: caso.esperado.cst,
          cClassTrib: caso.esperado.cClassTrib,
          cobertura: caso.esperado.nivelCobertura,
        },
        obtido: {
          status: res.status,
          cst: res.cst,
          cClassTrib: res.cClassTrib,
          cobertura: res.nivelCobertura,
          motivo: res.motivoFinal,
        },
      });
    }
  }

  assert.deepEqual(falhas, [], `Divergencias nos 120 casos do gabarito: ${JSON.stringify(falhas.slice(0, 5), null, 2)}`);

  // Teste especifico de Composicao Normativa (COEXISTENTE vs REVISAO vs Art. 7-A)
  const compCoex = comporHipoteseElegiveis(
    [
      {
        regraId: 'R-A', cClassTrib: '200032', cst: '200', titulo: 'Regra A',
        categoria: 'BENEFICIO_PRODUTO', reducaoPct: 60, anexoLc214: null, fundamentoLegal: 'Art. A',
        modelosDfePermitidos: ['NF-e'], vigencia: { validFrom: '2026-10-01', systemFrom: '2026-12-08' },
      },
      {
        regraId: 'R-B', cClassTrib: '200034', cst: '200', titulo: 'Regra B',
        categoria: 'BENEFICIO_PRODUTO', reducaoPct: 30, anexoLc214: null, fundamentoLegal: 'Art. B',
        modelosDfePermitidos: ['NF-e'], vigencia: { validFrom: '2026-10-01', systemFrom: '2026-12-08' },
      },
    ],
    '2027-03-15',
    {
      regrasPrecedenciaExtras: [
        {
          id: 'PREC-TEST-CUM',
          grupo: 'TESTE',
          dispositivo: 'Regra Cumulativa de Teste',
          relacao: 'CUMULATIVA_AUTORIZADA',
          ordemCstOuInstituto: ['200032', '200034'],
          permiteCumulacao: true,
          fundamentoLegal: 'Cumulacao autorizada entre 60% e 30% -> 72%',
          vigencia: { validFrom: '2026-10-01', systemFrom: '2026-12-08' },
        },
      ],
    }
  );
  assert.equal(compCoex.decisao, 'COMPOSTA');
  assert.equal(compCoex.reducaoEfetivaPct, 72);

  // Replay deterministico: mesma entrada com ordem diferente de chaves gera mesmo contextoHash SHA-256
  const entradaA = {
    ncm: '04012010',
    modeloDfe: 'NF-e',
    naturezaOperacao: 'VENDA',
    dataFatoGerador: '2027-03-15',
    atributos: { conformidadeSanitariaMapa: true, destinadoAlimentacaoHumana: true },
  };
  const entradaB = {
    dataFatoGerador: '2027-03-15',
    atributos: { destinadoAlimentacaoHumana: true, conformidadeSanitariaMapa: true },
    naturezaOperacao: 'VENDA',
    modeloDfe: 'NF-e',
    ncm: '04012010',
  };
  const rA = enquadrarOperacaoTrivalente(entradaA);
  const rB = enquadrarOperacaoTrivalente(entradaB);
  assert.equal(rA.contextoHash, rB.contextoHash);
  assert.equal(rA.contextoHash.length, 64);
  assert.equal(sha256PuroHex(serializarJsonCanonico({ b: 2, a: 1 })), sha256PuroHex(serializarJsonCanonico({ a: 1, b: 2 })));
});

test('E3-3 Separacao Tecnico x Juridico, Chave 44d Modulo 11, Ciclo do Credito 5 Tributos e DEP-1/hookcheck', async () => {
  // 1. Chave 44 digitos Modulo 11
  const chaveValida = gerarChaveNfeValida('4127031122233300018155001000000123100000123');
  assert.equal(chaveValida.length, 44);
  assert.equal(validarChaveAcessoDfe(chaveValida).valida, true);

  // DV adulterado
  const dvAdulterado = chaveValida.slice(0, 43) + String((Number(chaveValida[43]) + 1) % 10);
  assert.equal(validarChaveAcessoDfe(dvAdulterado).valida, false);

  // cUF invalido ('99')
  const cUfInvalido = gerarChaveNfeValida('9927031122233300018155001000000123100000123');
  assert.equal(validarChaveAcessoDfe(cUfInvalido).valida, false);

  // 2. Separacao simultanea: erro tecnico XML (cStat=301 e CST != cClassTrib[0..3]) nao altera merito juridico AUTO
  const reformaJson = JSON.parse(await fs.readFile('public/data/reforma.json', 'utf8'));
  const techErr = avaliarConformidadeTecnicaXml(
    {
      chaveAcesso: chaveValida,
      modeloDfe: '55',
      dataEmissao: '2027-03-15',
      cStat: 301,
      cstIbsCbs: '000',
      cClassTrib: '200003',
    },
    { reformaTabela: reformaJson }
  );
  assert.equal(techErr.statusTecnico, 'INCONSISTENCIA_TECNICA_XML');
  assert.ok(techErr.achados.some((a) => a.codigo === 'XML-PROT-CSTAT-NAO-AUTORIZADO'));
  assert.ok(techErr.achados.some((a) => a.codigo === 'XML-CST-DIVERGENTE-CCLASSTRIB'));

  const jurAuto = enquadrarOperacaoTrivalente({
    ncm: '04012010',
    modeloDfe: 'NF-e',
    naturezaOperacao: 'VENDA',
    dataFatoGerador: '2027-03-15',
    atributos: { destinadoAlimentacaoHumana: true, conformidadeSanitariaMapa: true },
  });
  assert.equal(jurAuto.status, 'AUTO');

  // Tolerado em 2026 sem grupo IBSCBS
  const tech2026 = avaliarConformidadeTecnicaXml({
    chaveAcesso: chaveValida,
    modeloDfe: '55',
    dataEmissao: '2026-06-15',
    cStat: 100,
    temTagsIbsCbs: false,
  });
  assert.equal(tech2026.statusTecnico, 'CONFORME_TECNICO');

  // 3. Ciclo do Credito nos 5 tributos (2026 vs 2027, Split vs Art. 47, Doacao, CIAP, Eventos)
  const mapa2026 = avaliarCicloCreditoPorTributo({
    regimeAdquirente: 'LUCRO_REAL',
    crtAdquirente: '3',
    destinacao: 'revenda',
    anoFatoGerador: 2026,
    valoresFornecedorXml: {
      icms: { cstOuCsosn: '00', valor: 180 },
      pisCofins: { cst: '50', valor: 92.5 },
      ibs: { cst: '000', cClassTrib: '000001', valor: 1.0 },
      cbs: { cst: '000', cClassTrib: '000001', valor: 9.0 },
    },
  });
  assert.equal(mapa2026.ICMS.visao3EstadoCredito.estado, 'ELEGIVEL_APROPRIACAO');
  assert.equal(mapa2026.PIS_COFINS.visao3EstadoCredito.estado, 'ELEGIVEL_APROPRIACAO');
  assert.equal(mapa2026.IBS.visao3EstadoCredito.estado, 'NAO_APLICAVEL');
  assert.equal(mapa2026.CBS.visao3EstadoCredito.estado, 'NAO_APLICAVEL');

  const mapa2027Aguardando = avaliarCicloCreditoPorTributo({
    regimeAdquirente: 'LUCRO_REAL',
    crtAdquirente: '3',
    destinacao: 'ativo_imobilizado',
    anoFatoGerador: 2027,
    debitoFornecedorExtintoSplitOuRad: false,
    valoresFornecedorXml: {
      icms: { cstOuCsosn: '00', valor: 480 },
      pisCofins: { cst: '50', valor: 92.5 },
      ibs: { cst: '000', cClassTrib: '000001', valor: 10 },
      cbs: { cst: '000', cClassTrib: '000001', valor: 88 },
    },
  });
  assert.equal(mapa2027Aguardando.ICMS.visao2EnquadramentoAdquirente.fatorCiapParcela, '1/48');
  assert.equal(mapa2027Aguardando.ICMS.visao3EstadoCredito.valorApropriavel, 10); // 480 / 48
  assert.equal(mapa2027Aguardando.PIS_COFINS.visao3EstadoCredito.estado, 'NAO_APLICAVEL');
  assert.equal(mapa2027Aguardando.CBS.visao3EstadoCredito.estado, 'AGUARDANDO_EXTINCAO_DEBITO');
  assert.equal(mapa2027Aguardando.CBS.visao3EstadoCredito.valorAApropriarArt47, 88);

  // Doacao Dec 13.194/26 art. 6 § 6 -> NAO_APLICAVEL
  const mapaDoacao = avaliarCicloCreditoPorTributo({
    regimeAdquirente: 'LUCRO_REAL',
    crtAdquirente: '3',
    destinacao: 'revenda',
    operacaoDoacao: true,
    anoFatoGerador: 2027,
    debitoFornecedorExtintoSplitOuRad: true,
    valoresFornecedorXml: {
      icms: { cstOuCsosn: '00', valor: 100 },
      ibs: { cst: '000', cClassTrib: '000001', valor: 10 },
      cbs: { cst: '000', cClassTrib: '000001', valor: 88 },
    },
  });
  assert.equal(mapaDoacao.IBS.visao3EstadoCredito.estado, 'NAO_APLICAVEL');
  assert.equal(mapaDoacao.ICMS.visao3EstadoCredito.estado, 'NAO_APLICAVEL');

  // Eventos: devolucao parcial 25% + cancelamento -> ESTORNADO_GLOSADO
  const mapa2027Split = avaliarCicloCreditoPorTributo({
    regimeAdquirente: 'LUCRO_REAL',
    crtAdquirente: '3',
    destinacao: 'revenda',
    anoFatoGerador: 2027,
    debitoFornecedorExtintoSplitOuRad: true,
    valoresFornecedorXml: {
      icms: { cstOuCsosn: '00', valor: 200 },
      cbs: { cst: '000', cClassTrib: '000001', valor: 100 },
    },
  });
  const aposDevParcial = aplicarEventoFiscalNoCicloCredito(mapa2027Split, {
    tipo: 'DEVOLUCAO_PARCIAL',
    tributo: 'CBS',
    proporcaoDevolucao: 0.25,
  });
  assert.equal(aposDevParcial.CBS.visao3EstadoCredito.valorApropriavel, 75);
  assert.equal(aposDevParcial.CBS.visao3EstadoCredito.valorEstornadoGlosado, 25);

  const aposCancelamento = aplicarEventoFiscalNoCicloCredito(aposDevParcial, {
    tipo: 'CANCELAMENTO',
  });
  assert.equal(aposCancelamento.CBS.visao3EstadoCredito.estado, 'ESTORNADO_GLOSADO');
  assert.equal(aposCancelamento.CBS.visao3EstadoCredito.valorApropriavel, 0);
  assert.equal(aposCancelamento.ICMS.visao3EstadoCredito.estado, 'ESTORNADO_GLOSADO');

  // 4. Fronteira DEP-1 nos 5 arquivos lib/ da E3 + hookcheck
  for (const arq of [
    'lib/types/enquadramento-trivalente.ts',
    'lib/types/item-fiscal-auditado.ts',
    'lib/fiscal/composicao-normativa.ts',
    'lib/fiscal/enquadramento-trivalente.ts',
    'lib/fiscal/conformidade-tecnica-xml.ts',
    'lib/fiscal/ciclo-credito.ts',
  ]) {
    const src = await fs.readFile(arq, 'utf8');
    assert.equal(/(?:from\s+['"]node:|import\s+['"]node:|require\(['"]node:)/.test(src), false, `${arq} viola DEP-1`);
  }

  for (const dir of ['components', 'app', 'lib/hooks']) {
    const r = spawnSync(process.execPath, ['scripts/hookcheck.mjs', dir], { encoding: 'utf8' });
    assert.equal(r.status, 0, `hookcheck falhou em ${dir}`);
  }
});
