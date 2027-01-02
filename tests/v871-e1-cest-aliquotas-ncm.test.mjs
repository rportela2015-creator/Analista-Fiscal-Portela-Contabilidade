/**
 * Suíte TDD — Etapa E1 da Release v8.7.1:
 *  - E1-1: Anti-Colisão CEST/MVA (exatidão 8d, desambiguação semântica e revogações PR/SP)
 *  - E1-2: Alíquota Seletiva PR em Bebidas Quentes (27% + 2% FECOP = 29%), Bloqueio 3808.94 e 1601.00.00
 *  - E1-3: Sugestões NCM/NESH Qualificadas, NCM Inexistente, Imutabilidade EFD C100/C170 e DEP-1/DEP-6
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { mods } from 'ncm:libs';

import {
  ehSaneanteOuDomissanitario3808,
  resolverAliquotaPrSegura,
  resolverCestMvaSeguro,
} from '../lib/fiscal/cest-mva-resolver.ts';
import {
  buscarClassTribPorNcmOficial,
  sanitizarParClassTribReducao,
} from '../lib/fiscal/reforma-tabela-oficial.ts';
import { resolverAliquotasVigentesDePara } from '../lib/fiscal/de-para/aliquotas-vigentes.ts';
import { avaliarDesconformidadeDePara } from '../lib/fiscal/de-para/regras-desconformidade.ts';
import { construirItemDePara } from '../lib/fiscal/de-para/builder-de-para.ts';
import { gerarSugestoesClassificacaoDeterministica } from '../lib/fiscal/sugestor-classificacao.ts';
import {
  avaliarAderenciaNcm,
  validarNcmNaTabelaOficial,
} from '../lib/fiscal/aderencia-ncm.ts';

globalThis.fetch = async (u) => {
  const url = String(u).split('?v=')[0];
  const rel = url.replace(/^\//, '');
  try {
    const t = await fs.readFile(path.join(process.cwd(), 'public', rel), 'utf8');
    return { ok: true, status: 200, json: async () => JSON.parse(t) };
  } catch {
    return { ok: false, status: 404, json: async () => null };
  }
};

const ds = await mods.data.loadDataset();
await ds.pronto;
const marco = await mods.marco.loadMarcoLegal();
const reforma = JSON.parse(
  await fs.readFile(path.join(process.cwd(), 'public', 'data', 'reforma.json'), 'utf8')
);

// ════════════════════════════════════════════════════════════════════════════
// E1-1: FIM DA COLISÃO GULOSA NO MATCH NCM -> CEST / MVA + REVOGAÇÕES PR/SP
// ════════════════════════════════════════════════════════════════════════════
test('E1-1 Anti-Colisão CEST/MVA nos 10 casos reais, CSOSN 500 em salgadinhos e revogações PR/SP', () => {
  // 1. 1211.90.90: Abacateiro (chá/erva medicinal) vs Henna (cosmético 20.001.00) vs Ambíguo
  const abacateiro = resolverCestMvaSeguro({
    ncm: '12119090',
    descricao: 'Abacateiro folhas secas chá natural 100g',
    uf: 'PR',
    dataFatoGerador: '2026-06-01',
  });
  assert.notEqual(abacateiro.cestTabela, '2000100', 'Erva medicinal nunca deve receber CEST 20.001.00 (Henna)');
  assert.equal(abacateiro.cestTabela, '1709700');
  assert.equal(abacateiro.sujeitoSt, false);
  assert.equal(abacateiro.mvaOriginalPct, 0);

  const henna = resolverCestMvaSeguro({
    ncm: '12119090',
    descricao: 'Henna em pó para sobrancelha 100g',
    uf: 'PR',
    dataFatoGerador: '2026-06-01',
  });
  assert.equal(henna.sujeitoSt, true);
  assert.equal(henna.cestTabela, '2000100');
  assert.equal(henna.mvaOriginalPct, 46.78);

  const ervaAmbigua = resolverCestMvaSeguro({
    ncm: '12119090',
    descricao: 'Extrato vegetal seco especial lote 01',
    uf: 'PR',
    dataFatoGerador: '2026-06-01',
  });
  assert.equal(ervaAmbigua.cestAmbiguo, true);
  assert.equal(ervaAmbigua.codigoAlerta, 'CEST_AMBIGUO_REQUER_CONFERENCIA');

  // 2, 3, 9, 10. Posição 2106.90.*: suplementos, adoçantes, lanches e gomas sem açúcar jamais recebem 03.012/03.013
  for (const caso2106 of [
    { desc: 'Acalentus Melatonina 21069030 cápsulas', ncm: '21069030' },
    { desc: 'Adoçante Stevia líquido 80ml', ncm: '21069090' },
    { desc: 'Lanches barra proteica integral', ncm: '21069090' },
    { desc: 'Chiclete Trident goma de mascar sem açúcar', ncm: '21069050' },
  ]) {
    const res = resolverCestMvaSeguro({
      ncm: caso2106.ncm,
      descricao: caso2106.desc,
      uf: 'PR',
      dataFatoGerador: '2026-06-01',
    });
    assert.equal(res.sujeitoSt, false, `${caso2106.desc} não deve receber ST de energético/xarope`);
    assert.equal(res.mvaOriginalPct, 0);
    assert.ok(
      !['0301200', '0301300', '0301400', '0301500', '0301600'].includes(res.cestTabela || ''),
      `${caso2106.desc} recebeu CEST indevido: ${res.cestTabela}`
    );
  }

  // Caso positivo controlado em 2106.90: Xarope pré-mix / Energético continuam reconhecidos pela descrição
  const xarope = resolverCestMvaSeguro({
    ncm: '21069010',
    descricao: 'Xarope concentrado pré-mix para máquina de refrigerante',
    uf: 'PR',
    dataFatoGerador: '2026-06-01',
  });
  assert.equal(xarope.sujeitoSt, true);
  assert.equal(xarope.cestTabela, '0301200');
  assert.equal(xarope.mvaOriginalPct, 140);

  // 4, 5, 6, 7. Proibição de colisão por prefixo entre subitens 8d distintos
  const biscoito = resolverCestMvaSeguro({
    ncm: '19053100',
    descricao: 'Biscoito Integral 150g',
    uf: 'PR',
    dataFatoGerador: '2026-06-01',
  });
  assert.notEqual(biscoito.cestTabela, '1703100');
  assert.equal(biscoito.sujeitoSt, false);

  const boloIntegral = resolverCestMvaSeguro({
    ncm: '19019090',
    descricao: 'Bolo Integral mistura especial',
    uf: 'PR',
    dataFatoGerador: '2026-06-01',
  });
  assert.notEqual(boloIntegral.cestTabela, '1701300');
  assert.notEqual(boloIntegral.cestTabela, '2300200');
  assert.equal(boloIntegral.sujeitoSt, false);

  const cacau50 = resolverCestMvaSeguro({
    ncm: '18061000',
    descricao: 'Cacau em pó 50% com açúcar',
    uf: 'PR',
    dataFatoGerador: '2026-06-01',
  });
  assert.notEqual(cacau50.cestTabela, '1700200');
  assert.notEqual(cacau50.cestTabela, '2300200');
  assert.equal(cacau50.sujeitoSt, false);

  const paoDeForma = resolverCestMvaSeguro({
    ncm: '19059010',
    descricao: 'Pão de Forma tradicional 500g',
    uf: 'PR',
    dataFatoGerador: '2026-06-01',
  });
  assert.notEqual(paoDeForma.cestTabela, '1703100');
  assert.equal(paoDeForma.cestTabela, '1706000');
  assert.equal(paoDeForma.sujeitoSt, false);

  // 8. 1905.90.90: Doritos (17.031.00 + CSOSN 500), Biscoito Polvilho (17.031.02), Pão Francês (sem ST), Ambíguo (alerta)
  const doritosCest = resolverCestMvaSeguro({
    ncm: '19059090',
    descricao: 'Salgadinho Doritos Nacho 84g',
    uf: 'PR',
    dataFatoGerador: '2026-06-01',
  });
  assert.equal(doritosCest.sujeitoSt, true);
  assert.equal(doritosCest.cestTabela, '1703100');
  assert.equal(doritosCest.mvaOriginalPct, 55.15);

  const doritosDePara = construirItemDePara({
    trilha: 'SAIDA_ERP',
    codigoProduto: 'DOR-84',
    descricaoProduto: 'Salgadinho Doritos Queijo Nacho 84g',
    ncmAtual: '19059090',
    regimeTributario: 'simples',
    crtEmitente: '1',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    dataFatoGerador: '2026-06-01',
    ds,
    marcoLegal: marco,
    reforma,
  });
  assert.equal(doritosDePara.aliquotasVigentes.stStatus, 'SUJEITO_ST');
  assert.equal(
    doritosDePara.camposComparativos.find((c) => c.campo === 'CEST')?.valorRecomendado,
    '1703100'
  );
  assert.equal(
    doritosDePara.camposComparativos.find((c) => c.campo === 'CST/CSOSN')?.valorRecomendado,
    '500',
    'Salgadinho 19059090 no Simples deve preservar CSOSN 500 na revenda (sem perda 500 -> 102)'
  );

  const polvilho = resolverCestMvaSeguro({
    ncm: '19059090',
    descricao: 'Biscoito de polvilho assado tradicional 100g',
    uf: 'PR',
    dataFatoGerador: '2026-06-01',
  });
  assert.equal(polvilho.sujeitoSt, true);
  assert.equal(polvilho.cestTabela, '1703102');

  const paoFrances = resolverCestMvaSeguro({
    ncm: '19059090',
    descricao: 'Pão francês fresquinho kg',
    uf: 'PR',
    dataFatoGerador: '2026-06-01',
  });
  assert.equal(paoFrances.sujeitoSt, false);
  assert.notEqual(paoFrances.cestTabela, '1703100');

  const ambiguo19059090 = resolverCestMvaSeguro({
    ncm: '19059090',
    descricao: 'Produto assado padaria especial',
    uf: 'PR',
    dataFatoGerador: '2026-06-01',
  });
  assert.equal(ambiguo19059090.sujeitoSt, false);
  assert.equal(ambiguo19059090.cestAmbiguo, true);
  assert.equal(ambiguo19059090.codigoAlerta, 'CEST_AMBIGUO_REQUER_CONFERENCIA');

  // Revogações PR (Dec. 6.048/2024 e Dec. 12.828/2026) & SP (17.094.00 doces/geleias + anexos SRE)
  const prDec6048 = resolverCestMvaSeguro({
    ncm: '39241000',
    descricao: 'Pote plástico doméstico',
    uf: 'PR',
    dataFatoGerador: '2025-01-15',
  });
  assert.equal(prDec6048.sujeitoSt, false);
  assert.equal(prDec6048.excluidoDaSt, true);

  const prDec12828 = resolverCestMvaSeguro({
    ncm: '84713012',
    descricao: 'Notebook portátil 15 pol',
    uf: 'PR',
    dataFatoGerador: '2026-04-01',
  });
  assert.equal(prDec12828.sujeitoSt, false);
  assert.equal(prDec12828.excluidoDaSt, true);

  const prExcecaoAcumulador = resolverCestMvaSeguro({
    ncm: '85078000',
    cest: '2103900',
    descricao: 'Acumulador elétrico estacionário',
    uf: 'PR',
    dataFatoGerador: '2026-06-01',
  });
  assert.equal(prExcecaoAcumulador.sujeitoSt, true);
  assert.equal(prExcecaoAcumulador.cestTabela, '2103900');

  const spGeleia17094 = resolverCestMvaSeguro({
    ncm: '20079910',
    cest: '1709400',
    descricao: 'Geleia de morango vidro 320g',
    uf: 'SP',
    dataFatoGerador: '2026-06-01',
  });
  assert.equal(spGeleia17094.sujeitoSt, false);
  assert.equal(spGeleia17094.excluidoDaSt, true);
  assert.equal(spGeleia17094.mvaOriginalPct, 0);

  const spMedRevogado = resolverCestMvaSeguro({
    ncm: '30049069',
    descricao: 'Medicamento genérico comprimido',
    uf: 'SP',
    dataFatoGerador: '2026-06-01',
  });
  assert.equal(spMedRevogado.sujeitoSt, false);
  assert.equal(spMedRevogado.excluidoDaSt, true);
});

// ════════════════════════════════════════════════════════════════════════════
// E1-2: ALÍQUOTA SELETIVA PR BEBIDAS QUENTES & BLOQUEIO DE FALSOS BENEFÍCIOS
// ════════════════════════════════════════════════════════════════════════════
test('E1-2 Bebidas quentes PR (27% + 2% FECOP = 29%), bloqueio 3808.94 e vedação CST 410 em 1601.00.00', () => {
  // 1. Cachaça aguardente em 2207.20.20 e 2208.40.00 no PR -> 27% + 2% FECOP = 29%
  for (const ncmBebida of ['22072020', '22084000']) {
    const aliqSec = resolverAliquotaPrSegura(ncmBebida, '2026-06-01', {
      descricao: 'Cachaça aguardente artesanal 965ml',
    });
    assert.equal(aliqSec.aliquotaBasePct, 27, `${ncmBebida}: base ICMS PR deve ser 27%`);
    assert.equal(aliqSec.fecopPct, 2, `${ncmBebida}: FECOP Anexo XII deve ser 2%`);
    assert.equal(aliqSec.aliquotaTotalPct, 29, `${ncmBebida}: total PR deve ser 29%`);
    assert.equal(aliqSec.ehCombustivelMonofasico, false);

    const vig = resolverAliquotasVigentesDePara({
      ncm: ncmBebida,
      descricaoProduto: 'Cachaça aguardente 965ml',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      dataFatoGerador: '2026-06-01',
      marcoLegal: marco,
      reforma,
    });
    assert.equal(vig.icmsInternoBasePrPct, 27);
    assert.equal(vig.fecopPct, 2);
    assert.equal(vig.icmsTotalPrPct, 29);
    assert.equal(vig.marcacaoFecopErp, '##FECOP2.00##');
  }

  // Etanol combustível 2207.20.10 continua monofásico ad rem
  const etanol = resolverAliquotaPrSegura('22072010', '2026-06-01', {
    descricao: 'Álcool etílico hidratado combustível',
  });
  assert.equal(etanol.ehCombustivelMonofasico, true);

  // 2. Cloro Pastilha 3808.94.19 -> zero benefício agrícola (200038 / 60% / Conv. 100/97 CST 51/41) e zero 000001 + 60%
  assert.equal(ehSaneanteOuDomissanitario3808('38089419', 'Cloro Pastilha Tricloro Piscina 200g'), true);
  assert.equal(
    buscarClassTribPorNcmOficial('38089419', { descricao: 'Cloro Pastilha Tricloro Piscina 200g' }),
    null
  );
  // Inseticida 3808.91.99 preservado para não quebrar regressão agrícola
  assert.equal(buscarClassTribPorNcmOficial('38089199')?.cClassTrib, '200038');

  const vigCloro = resolverAliquotasVigentesDePara({
    ncm: '38089419',
    descricaoProduto: 'Cloro Pastilha para Piscina 200g',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    regimeTributario: 'presumido',
    dataFatoGerador: '2026-06-01',
    marcoLegal: marco,
    reforma,
  });
  assert.equal(vigCloro.reformaTributaria.cClassTrib, '');
  assert.equal(vigCloro.reformaTributaria.reducaoIbsCbsPct, 0);
  assert.equal(vigCloro.reformaTributaria.enquadramentoPendente, true);

  const sugestCloro = gerarSugestoesClassificacaoDeterministica(
    {
      descricao: 'Cloro Pastilha Desinfetante Piscina 200g',
      ncmAtual: '38089419',
      regimeTributario: 'presumido',
      crt: '3',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      reforma,
    },
    ds
  );
  const candCloro = sugestCloro.candidatos.find((c) => c.ncm === '38089419');
  assert.ok(candCloro, 'Deve retornar candidato 38089419');
  assert.notEqual(candCloro.cstCsosnSaidaSugerido, '51', 'Saneante não pode receber diferimento agro CST 51');
  assert.notEqual(candCloro.cstCsosnSaidaSugerido, '41', 'Saneante não pode receber Convênio 100/97 CST 41');
  assert.ok(
    !candCloro.opcoesIbsCbs.some((o) => o.cClassTrib === '200038'),
    'Saneante 38089419 não pode receber 200038 (Defensivos Agrícolas)'
  );
  assert.ok(
    !candCloro.opcoesIbsCbs.some((o) => o.cClassTrib === '000001' && o.reducaoPct > 0),
    'Proibida contradição cClassTrib 000001 + Redução > 0%'
  );

  // Teste direto do sanitizador contra contradição impossível
  const sanContrad = sanitizarParClassTribReducao({
    cClassTrib: '000001',
    cstIbsCbs: '000',
    reducaoIbsCbsPct: 60,
    ncm: '38089419',
    operacao: 'interna',
  });
  assert.equal(sanContrad.reducaoIbsCbsPct, 0);

  // 3. Mortadela 1601.00.00 -> ZERO CST 410 em venda mercantil interna (todos os regimes)
  for (const reg of ['simples', 'presumido', 'real']) {
    const mortadela = construirItemDePara({
      trilha: 'SAIDA_ERP',
      codigoProduto: '33',
      descricaoProduto: '33 - MORTADELA AURORA PEPERI FRIMESA',
      ncmAtual: '16010000',
      regimeTributario: reg,
      ufOrigem: 'PR',
      ufDestino: 'PR',
      finalidadeOperacao: 'revenda',
      dataFatoGerador: '2026-06-01',
      ds,
      marcoLegal: marco,
      reforma,
    });
    assert.notEqual(mortadela.aliquotasVigentes.reformaTributaria.cstIbsCbs, '410');

    const sugMort = gerarSugestoesClassificacaoDeterministica(
      {
        descricao: 'MORTADELA AURORA PEPERI FRIMESA',
        ncmAtual: '16010000',
        regimeTributario: reg,
        ufOrigem: 'PR',
        ufDestino: 'PR',
        reforma,
      },
      ds
    );
    for (const c of sugMort.candidatos) {
      assert.ok(
        !c.opcoesIbsCbs.some((o) => o.cstIbsCbs === '410'),
        `1601.00.00 (${reg}) não deve emitir CST 410 por default`
      );
    }
  }
});

// ════════════════════════════════════════════════════════════════════════════
// E1-3: NCM INEXISTENTE, SUGESTÕES NCM/NESH, IMUTABILIDADE E GUARDAS DEP-1/6
// ════════════════════════════════════════════════════════════════════════════
test('E1-3 Validação NCM inexistente, sugestões qualificadas NCM/NESH, imutabilidade XML e DEP-1/DEP-6', async () => {
  // 1. Validação estrita contra tabela oficial (ncm.json) -> NCM_INEXISTENTE_TABELA_OFICIAL
  const valInex = validarNcmNaTabelaOficial('20079999', ds);
  assert.equal(valInex.valido, false);
  assert.equal(valInex.codigoAlerta, 'NCM_INEXISTENTE_TABELA_OFICIAL');

  const aderInex = avaliarAderenciaNcm('Açaí médio 12% polpa congelada', '20079999', ds);
  assert.equal(aderInex.codigoBloqueio, 'NCM_INEXISTENTE_TABELA_OFICIAL');
  assert.equal(aderInex.statusAderencia, 'DIVERGENTE');
  assert.ok(aderInex.candidatosRgi.some((c) => c.ncm === '08119000' || c.ncm === '21069090'));

  const descInex = avaliarDesconformidadeDePara({
    trilha: 'ENTRADA_XML',
    codigoProduto: 'AC-99',
    descricaoProduto: 'Açaí médio 12%',
    ncmAtual: '20079999',
    ncmValidoSiscomex: false,
    regimeTributario: 'presumido',
    ufOrigem: 'PR',
    ufDestino: 'PR',
  });
  assert.equal(descInex.severidade, 'BLOQUEANTE');
  assert.ok(descInex.ocorrencias.some((o) => o.codigo === 'NCM_INEXISTENTE_TABELA_OFICIAL'));

  // 2. Açaí em 2007.99.21 (geleia/cozido) -> bloqueia conflito e sugere 0811.90.00 / 2106.90.90, nunca 2007.99.21
  const aderAcai = avaliarAderenciaNcm('açai médio 12%', '20079921', ds);
  assert.equal(aderAcai.statusAderencia, 'DIVERGENTE');
  assert.ok(!aderAcai.candidatosRgi.some((c) => c.ncm === '20079921'), 'Nunca sugerir 20079921 para açaí');
  assert.ok(aderAcai.candidatosRgi.some((c) => c.ncm === '08119000'));
  assert.ok(aderAcai.candidatosRgi.some((c) => c.ncm === '21069090'));

  const sugAcai = gerarSugestoesClassificacaoDeterministica(
    { descricao: 'açai médio 12%', ncmAtual: '20079921', regimeTributario: 'simples', ufOrigem: 'PR', ufDestino: 'PR', reforma },
    ds
  );
  assert.ok(!sugAcai.candidatos.some((c) => c.ncm === '20079921'), 'Sugestor não deve devolver 20079921 para açaí');
  assert.ok(sugAcai.candidatos.some((c) => c.ncm === '08119000'));
  assert.ok(sugAcai.candidatos.some((c) => c.ncm === '21069090'));

  // 3. Bombom Sonho de Valsa / Ouro Branco em 1905.32.00 -> elimina falso Score 0%
  for (const descBombom of ['BOMBOM SONHO DE VALSA 1KG', 'BOMBOM OURO BRANCO 1KG']) {
    const aderBombom = avaliarAderenciaNcm(descBombom, '19053200', ds);
    assert.equal(aderBombom.statusAderencia, 'ADERENTE', `${descBombom} deve ser ADERENTE em 1905.32.00`);
    assert.ok(aderBombom.scoreAderencia >= 72, `${descBombom} score (${aderBombom.scoreAderencia}) não pode ficar em 0%`);
  }

  // 4. Pão francês em 1905.90.10 -> Recomendado Saída 19059090, NCM Escriturado Entrada XML imutável (19059010)
  const deParaPao = construirItemDePara({
    trilha: 'ENTRADA_XML',
    codigoProduto: 'PAO-01',
    descricaoProduto: 'Pão francês tradicional kg',
    ncmAtual: '19059010',
    ncmEscrituradoEntrada: '19059010',
    regimeTributario: 'presumido',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    ds,
    marcoLegal: marco,
    reforma,
  });
  assert.equal(deParaPao.ncmEscrituradoEntrada, '19059010');
  assert.equal(deParaPao.ncmRecomendado, '19059090');

  // 5. Cerveja Bavaria em 2202.10.00 -> sugere 2203.00.00 no topo e preenche ncmRecomendado
  const deParaCerveja = construirItemDePara({
    trilha: 'ENTRADA_XML',
    codigoProduto: 'CERV-01',
    descricaoProduto: 'Cerveja Bavaria Lata 350ml',
    ncmAtual: '22021000',
    ncmEscrituradoEntrada: '22021000',
    regimeTributario: 'real',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    ds,
    marcoLegal: marco,
    reforma,
  });
  assert.equal(deParaCerveja.ncmEscrituradoEntrada, '22021000');
  assert.equal(deParaCerveja.ncmRecomendado, '22030000');
  assert.equal(deParaCerveja.sugestoesDeterministicas?.[0]?.ncm, '22030000');

  // 6. Suco Tang em 2106.90.10 -> sugere 2106.90.29 / 2106.90.90
  const sugTang = gerarSugestoesClassificacaoDeterministica(
    { descricao: 'Suco Tang Laranja pó para refresco 18g', ncmAtual: '21069010', regimeTributario: 'presumido', ufOrigem: 'PR', ufDestino: 'PR', reforma },
    ds
  );
  assert.ok(['21069029', '21069090'].includes(sugTang.candidatos[0]?.ncm || ''));

  // 7. Bolo / Cuca / Bolacha / Polvilho em 1901.10.90 -> 1905.31.00 / 1905.90.90
  const sugBolacha = gerarSugestoesClassificacaoDeterministica(
    { descricao: 'Bolacha doce maria pacote 400g', ncmAtual: '19011090', regimeTributario: 'simples', ufOrigem: 'PR', ufDestino: 'PR', reforma },
    ds
  );
  assert.equal(sugBolacha.conflitoNaturezaDetectado, true);
  assert.equal(sugBolacha.candidatos[0]?.ncm, '19053100');

  const sugCuca = gerarSugestoesClassificacaoDeterministica(
    { descricao: 'Cuca caseira de banana (cuke)', ncmAtual: '19011090', regimeTributario: 'simples', ufOrigem: 'PR', ufDestino: 'PR', reforma },
    ds
  );
  assert.equal(sugCuca.conflitoNaturezaDetectado, true);
  assert.equal(sugCuca.candidatos[0]?.ncm, '19059090');

  // 8. Bomba manual de diesel tipo pera de borracha em 4016.10.10 -> 4016.99.90 / 8413.20.00
  const sugBomba = gerarSugestoesClassificacaoDeterministica(
    { descricao: 'Bomba manual de diesel tipo pera de borracha', ncmAtual: '40161010', regimeTributario: 'presumido', ufOrigem: 'PR', ufDestino: 'PR', reforma },
    ds
  );
  assert.equal(sugBomba.conflitoNaturezaDetectado, true);
  assert.ok(['40169990', '84132000'].includes(sugBomba.candidatos[0]?.ncm || ''));
  assert.ok(sugBomba.candidatos.some((c) => c.ncm === '84132000'));

  // 9. Cachaça / Aguardente em 2207.20.20 -> 2208.40.00 no topo
  const sugCachaca = gerarSugestoesClassificacaoDeterministica(
    { descricao: 'Cachaça aguardente de cana 965ml', ncmAtual: '22072020', regimeTributario: 'presumido', ufOrigem: 'PR', ufDestino: 'PR', reforma },
    ds
  );
  assert.equal(sugCachaca.conflitoNaturezaDetectado, true);
  assert.equal(sugCachaca.candidatos[0]?.ncm, '22084000');

  // 10. Fronteira DEP-1 estática nos módulos editados/criados em lib/fiscal/
  for (const rel of [
    'lib/fiscal/cest-mva-resolver.ts',
    'lib/fiscal/reforma-tabela-oficial.ts',
    'lib/fiscal/de-para/aliquotas-vigentes.ts',
    'lib/fiscal/de-para/regras-desconformidade.ts',
    'lib/fiscal/de-para/builder-de-para.ts',
    'lib/fiscal/glossario-nesh-comercial.ts',
    'lib/fiscal/sugestor-classificacao.ts',
    'lib/fiscal/aderencia-ncm.ts',
    'lib/fiscal/saneamento-ncm.ts',
  ]) {
    const src = await fs.readFile(path.join(process.cwd(), rel), 'utf8');
    assert.ok(!/from\s+['"]node:/.test(src), `${rel} viola DEP-1 importando node:*`);
    assert.ok(!/from\s+['"](?:@\/|\.\.\/)*(?:components|app)\//.test(src), `${rel} viola DEP-1 importando UI/app`);
  }
});
