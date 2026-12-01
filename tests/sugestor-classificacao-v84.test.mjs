import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  construirItemDePara,
  gerarSugestoesClassificacaoDeterministica,
  normalizarCstIbsCbs,
  normalizarEstadoInicialOperacaoUf,
  projetarParametrizacaoSaidaDeEntrada,
  reconciliarOperacaoEUfs,
  resolverSentidoDocumento,
} from '../lib/fiscal/de-para/index.ts';

let datasetCache = null;

async function carregarDatasetReal() {
  if (datasetCache) return datasetCache;
  const lerJson = async (rel) => JSON.parse(await fs.readFile(path.join(process.cwd(), rel), 'utf8'));
  const [records, hier, search, rules, reforma, frio, cest] = await Promise.all([
    lerJson('public/data/ncm.json'),
    lerJson('public/data/hierarquia.json'),
    lerJson('public/data/search.json'),
    lerJson('public/data/regras.json'),
    lerJson('public/data/reforma.json'),
    lerJson('public/data/ncm-frio.json'),
    lerJson('public/data/cest.json'),
  ]);
  const byD8 = new Map();
  for (const r of records) {
    const merged = Object.assign({}, r, frio[r.d8] || { cest: [], attrs: [] });
    byD8.set(merged.d8, merged);
    if (!byD8.has(merged.ncm)) byD8.set(merged.ncm, merged);
  }
  const recsMerged = Array.from(new Set(records.map((r) => byD8.get(r.d8))));
  const ds = {
    records: recsMerged,
    byD8,
    byNcm: byD8,
    hier,
    search,
    rules,
    cest,
    cfop: [],
    attrs: { codigos: [], defs: {} },
    meta: {
      gerado_em: '2026-12-01',
      ncm_vigente: '2026',
      ncm_ato: 'Res. Gecex 926/2026',
      fontes: {},
      contagens: { ncm: recsMerged.length },
      validacao: {},
    },
    reforma,
  };
  ds.pronto = Promise.resolve(ds);
  datasetCache = ds;
  return ds;
}

test('M2-1 Sentido do XML: ENTRADA_TERCEIRO projeta saída mantendo NCM de entrada imutável vs SAIDA_PROPRIA', () => {
  const entradaTerceiro = resolverSentidoDocumento({
    cnpjEmitente: '11.222.333/0001-81',
    cnpjDestinatario: '03.509.150/0001-13',
    cnpjEmpresaAtiva: '03509150000113',
  });
  assert.equal(entradaTerceiro.sentido, 'ENTRADA_TERCEIRO');
  assert.equal(entradaTerceiro.geraParametrizacaoSaida, true);
  assert.match(entradaTerceiro.explicacao, /EFD C100\/C170/i);
  assert.match(entradaTerceiro.explicacao, /futuras sa[ií]das/i);

  const projecaoNormal = projetarParametrizacaoSaidaDeEntrada(
    {
      ncmEscrituradoEntrada: '02071200',
      ncmSaneadoSaida: '16023220',
      cfopEntrada: '1102',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      dataFatoGerador: '2026-06-01',
    },
    {
      cnpj: '03.509.150/0001-13',
      uf: 'PR',
      regimeTributario: 'presumido',
    }
  );
  assert.equal(projecaoNormal.ncmEscrituradoEntrada, '02071200', 'NCM escriturado na entrada deve permanecer imutável');
  assert.equal(projecaoNormal.ncmSaidaProjetado, '16023220');
  assert.equal(projecaoNormal.cfopSaidaProjetado, '5405');
  assert.equal(projecaoNormal.cstCsosnSaidaProjetado, '60');

  const projecaoSimplesInterestadual = projetarParametrizacaoSaidaDeEntrada(
    {
      ncmEscrituradoEntrada: '84713012',
      cfopEntrada: '2102',
      ufOrigem: 'PR',
      ufDestino: 'SC',
      dataFatoGerador: '2026-06-01',
    },
    {
      cnpj: '03509150000113',
      uf: 'PR',
      regimeTributario: 'simples',
    }
  );
  assert.equal(projecaoSimplesInterestadual.ncmEscrituradoEntrada, '84713012');
  assert.equal(projecaoSimplesInterestadual.cfopSaidaProjetado, '6102');
  assert.equal(projecaoSimplesInterestadual.cstCsosnSaidaProjetado, '102');

  const saidaPropria = resolverSentidoDocumento({
    cnpjEmitente: '03.509.150/0001-13',
    cnpjDestinatario: '99.888.777/0001-66',
    cnpjEmpresaAtiva: '03509150000113',
  });
  assert.equal(saidaPropria.sentido, 'SAIDA_PROPRIA');
  assert.equal(saidaPropria.geraParametrizacaoSaida, false);
  assert.match(saidaPropria.explicacao, /sa[ií]da pr[oó]pria/i);
});

test('M2-2 Caso real FRANGO ASSADO / 02071200: aponta Capítulo 16 e elimina justificativa contraditória "NCM alinhado."', async () => {
  const ds = await carregarDatasetReal();
  const res = gerarSugestoesClassificacaoDeterministica(
    {
      descricao: 'FRANGO ASSADO',
      ncmAtual: '02071200',
      atividade: 'rotisserie',
      cnaePrincipal: '5611-2/01',
      regimeTributario: 'presumido',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      finalidade: 'revenda',
    },
    ds
  );

  assert.equal(res.conflitoNaturezaDetectado, true);
  assert.ok(res.candidatos.length >= 3 && res.candidatos.length <= 5, 'Deve devolver de 3 a 5 candidatos');
  const top1 = res.candidatos[0];
  assert.ok(top1.ncm.startsWith('160232'), `Top 1 esperado em 160232xx, veio ${top1.ncm}`);
  assert.ok(top1.evidenciaLegal.some((e) => /16|RGI|NESH|preparo|cozid/i.test(e)));
  assert.equal(top1.statusStPr, 'SUJEITO_ST');
  assert.ok(top1.mvaOriginalPct > 0);
  assert.ok(top1.cestSugerido && top1.cestSugerido.replace(/\D/g, '').startsWith('17079'));
  assert.equal(top1.cfopSaidaSugerido, '5405');
  assert.equal(top1.cstCsosnSaidaSugerido, '60');
  assert.equal(top1.cBenefSugerido, 'SEM_CBENEF');
  assert.ok(top1.opcoesIbsCbs.length > 0);
  for (const op of top1.opcoesIbsCbs) {
    assert.match(op.cstIbsCbs, /^\d{3}$/, 'CST IBS/CBS deve ter 3 dígitos válidos');
    assert.notEqual(op.cstIbsCbs, '01');
  }

  const item = construirItemDePara({
    trilha: 'ENTRADA_XML',
    codigoProduto: 'FRG-01',
    descricaoProduto: 'FRANGO ASSADO',
    ncmAtual: '02071200',
    ncmRecomendado: '02071200',
    ncmValidoSiscomex: false,
    confiancaNcmPct: 35,
    regimeTributario: 'presumido',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    ds,
  });

  const campoNcm = item.camposComparativos.find((c) => c.campo === 'NCM');
  assert.ok(campoNcm);
  assert.equal(campoNcm.divergente, true);
  assert.ok(!/NCM alinhado/i.test(campoNcm.justificativa), 'Justificativa não pode dizer NCM alinhado quando há divergência');
  assert.ok(Array.isArray(item.sugestoesDeterministicas) && item.sugestoesDeterministicas.length >= 3);
  assert.ok(item.sugestoesDeterministicas.some((c) => c.ncm.startsWith('160232')));
});

test('M2-3 Caso real PAO FRANCES / 19059010: prioriza 1905.90.90 com filtro por regime, alerta de ST e DEP-6', async () => {
  const ds = await carregarDatasetReal();

  const resSimples = gerarSugestoesClassificacaoDeterministica(
    {
      descricao: 'PAO FRANCES',
      ncmAtual: '19059010',
      atividade: 'padaria',
      cnaePrincipal: '1091-1/02',
      regimeTributario: 'simples',
      modalidadeSimples: 'tradicional',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      finalidade: 'revenda',
    },
    ds
  );
  assert.ok(resSimples.candidatos.length >= 2);
  const cand19059090 = resSimples.candidatos.find((c) => c.ncm === '19059090');
  assert.ok(cand19059090, 'Deve sugerir 1905.90.90 para Pão Francês');
  assert.equal(resSimples.candidatos[0].ncm, '19059090');
  assert.equal(cand19059090.cstCsosnSaidaSugerido.length, 3, 'Simples Nacional deve receber CSOSN de 3 dígitos');
  assert.ok(
    cand19059090.evidenciaLegal.some((e) => /17\.031\.00|cesta b[aá]sica|p[aã]o de forma/i.test(e)) ||
      /17\.031\.00|cesta b[aá]sica|p[aã]o de forma/i.test(cand19059090.alertaConflitoNatureza || '')
  );
  assert.equal(cand19059090.requerConfirmacaoManual, true);
  assert.ok(!cand19059090.opcoesIbsCbs.some((o) => o.cClassTrib === '000001' && !o.requerConfirmacaoManual));

  const resPresumido = gerarSugestoesClassificacaoDeterministica(
    {
      descricao: 'PAO FRANCES',
      ncmAtual: '19059010',
      atividade: 'padaria',
      cnaePrincipal: '1091-1/02',
      regimeTributario: 'presumido',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      finalidade: 'revenda',
    },
    ds
  );
  const candPres = resPresumido.candidatos.find((c) => c.ncm === '19059090');
  assert.ok(candPres);
  assert.equal(candPres.cstCsosnSaidaSugerido.length, 2, 'Lucro Presumido deve receber CST de 2 dígitos');
  assert.ok(candPres.opcoesIbsCbs.some((o) => o.cClassTrib === '200003' && o.cstIbsCbs === '200' && o.requerConfirmacaoManual));
  assert.ok(candPres.opcoesIbsCbs.every((o) => o.requerConfirmacaoManual === true));
});

test('M2-4 CST IBS/CBS 3 dígitos canônicos + reconciliação inicial PR/SP sem contradição', () => {
  assert.equal(normalizarCstIbsCbs('01', '410001'), '410');
  assert.equal(normalizarCstIbsCbs('01', '200003'), '200');
  assert.equal(normalizarCstIbsCbs('', '000001'), '000');
  assert.equal(normalizarCstIbsCbs('01', ''), '');
  assert.equal(normalizarCstIbsCbs('200', ''), '200');

  const normOp = normalizarEstadoInicialOperacaoUf({
    ufEmitente: 'PR',
    ufDestinatario: 'SP',
    operacao: 'interna',
  });
  assert.equal(normOp.operacao, 'interna');
  assert.equal(normOp.ufOrigem, 'PR');
  assert.equal(normOp.ufDestino, 'PR');
  assert.equal(normOp.ufEmitente, 'PR');
  assert.equal(normOp.ufDestinatario, 'PR');
  assert.equal(normOp.ultimaUfDestInterestadual, 'SP');

  const normUfs = normalizarEstadoInicialOperacaoUf(
    { ufEmitente: 'PR', ufDestinatario: 'SP', operacao: 'interna' },
    { priorizar: 'ufs' }
  );
  assert.equal(normUfs.operacao, 'interestadual');
  assert.equal(normUfs.ufOrigem, 'PR');
  assert.equal(normUfs.ufDestino, 'SP');

  const recNorm = reconciliarOperacaoEUfs(
    { operacao: 'interna', ufOrigem: 'PR', ufDestino: 'SP' },
    { tipo: 'normalizar' }
  );
  assert.equal(recNorm.operacao, 'interna');
  assert.equal(recNorm.ufDestino, 'PR');
});

test('M2-5 Isomorfismo DEP-1 (zero node:fs em lib/fiscal) e performance < 50ms/item em lote de 50 itens', async () => {
  const dirs = ['lib/fiscal', 'lib/fiscal/de-para'];
  for (const dir of dirs) {
    const entries = await fs.readdir(path.join(process.cwd(), dir), { withFileTypes: true });
    for (const ent of entries) {
      if (!ent.isFile() || !ent.name.endsWith('.ts')) continue;
      const src = await fs.readFile(path.join(process.cwd(), dir, ent.name), 'utf8');
      assert.ok(!/from\s+['"]node:fs/.test(src), `${dir}/${ent.name} não pode importar node:fs`);
      assert.ok(!/from\s+['"](?:@\/)?(?:components|app)\//.test(src), `${dir}/${ent.name} não pode importar components/ ou app/`);
    }
  }

  const ds = await carregarDatasetReal();
  // Warm-up único fora do lote para validar memoização por WeakMap<Dataset>
  gerarSugestoesClassificacaoDeterministica(
    {
      descricao: 'AQUECIMENTO CACHE DATASET',
      regimeTributario: 'presumido',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      finalidade: 'revenda',
    },
    ds
  );

  const amostras = [
    { descricao: 'FRANGO ASSADO', ncmAtual: '02071200', atividade: 'rotisserie' },
    { descricao: 'PAO FRANCES', ncmAtual: '19059010', atividade: 'padaria' },
    { descricao: 'NOTEBOOK DELL LATITUDE 14 POLEGADAS', ncmAtual: '39269090', atividade: 'informatica' },
    { descricao: 'CERVEJA PILSEN LATA 350ML', ncmAtual: '22030000', atividade: 'supermercado' },
    { descricao: 'ARROZ TIPO 1 PACOTE 5KG', ncmAtual: '10063021', atividade: 'supermercado' },
  ];

  const inicio = performance.now();
  for (let i = 0; i < 50; i++) {
    const item = amostras[i % amostras.length];
    const r = gerarSugestoesClassificacaoDeterministica(
      {
        descricao: item.descricao,
        ncmAtual: item.ncmAtual,
        atividade: item.atividade,
        regimeTributario: i % 2 === 0 ? 'presumido' : 'simples',
        ufOrigem: 'PR',
        ufDestino: 'PR',
        finalidade: 'revenda',
      },
      ds
    );
    assert.ok(r.candidatos.length >= 1);
  }
  const duracaoMs = performance.now() - inicio;
  const mediaMs = duracaoMs / 50;
  assert.ok(mediaMs < 50, `Média por item (${mediaMs.toFixed(2)} ms) excedeu o teto de 50 ms`);
});
