import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadDataset, loadReforma } from '../lib/data.ts';
import { classify } from '../lib/engine.ts';
import { consultarMvaStPr } from '../lib/engine/tabelas-pr.ts';
import { validarCbenefMultiUf } from '../lib/engine/tabelas-uf.ts';
import { gerarSugestoesClassificacaoDeterministica } from '../lib/fiscal/sugestor-classificacao.ts';
import cbenefPrJson from '../rules/cbenef-pr.json';

globalThis.fetch = async (u) => {
  let url = String(u);
  if (url.includes('?v=')) url = url.split('?v=')[0];
  const rel = url.replace(/^\//, '');
  const t = await fs.readFile(path.join(process.cwd(), 'public', rel), 'utf8');
  return { ok: true, status: 200, json: async () => JSON.parse(t) };
};

const ds = await loadDataset();
await ds.pronto;
const reforma = await loadReforma();

const GOLDEN_SET_35 = [
  { id: 1, desc: 'fios de cobre', esperados: ['85444900'], proibido: ['74031200'] },
  { id: 2, desc: 'fio de cobre flexivel 2,5mm', esperados: ['85444900'], proibido: ['7403', '7419'] },
  { id: 3, desc: 'cabo eletrico pp 3x2,5mm', esperados: ['85444900', '85444200'], proibido: ['854420'] },
  { id: 4, desc: 'eletroduto corrugado pvc', esperados: ['39172300', '39173229', '3917'], proibido: ['39173221', '39173251'] },
  { id: 5, desc: 'disjuntor unipolar 20a', esperados: ['85362000'], proibido: ['8535'] },
  { id: 6, desc: 'tomada 10a 2p+t', esperados: ['85366910', '85366990'], proibido: ['853690'] },
  { id: 7, desc: 'lampada led 9w', esperados: ['85395200'], proibido: [] },
  { id: 8, desc: 'chuveiro eletrico 220v', esperados: ['85161000'], proibido: ['3922'] },
  { id: 9, desc: 'camera de seguranca ip wifi', esperados: ['85258929', '85258919', '85258913'], proibido: ['9002'] },
  { id: 10, desc: 'fechadura porta externa', esperados: ['83014000'], proibido: ['830150'] },
  { id: 11, desc: 'cimento cp ii 50kg', esperados: ['25232910'], proibido: ['382440'] },
  { id: 12, desc: 'argamassa ac2 20kg', esperados: ['38245000'], proibido: [] },
  { id: 13, desc: 'tinta acrilica branca 18l', esperados: ['32091010'], proibido: ['3207'] },
  { id: 14, desc: 'tubo pvc esgoto 100mm', esperados: ['39172300'], proibido: ['39173251', '39173221'] },
  { id: 15, desc: 'cerveja de malte', esperados: ['22030000'], proibido: ['2202'] },
  { id: 16, desc: 'cerveja sem alcool 350ml', esperados: ['22029100'], proibido: ['2203'] },
  { id: 17, desc: 'refrigerante cola 2 litros', esperados: ['22021000'], proibido: ['8419'] },
  { id: 18, desc: 'agua mineral sem gas 500ml', esperados: ['22011000'], proibido: ['8405'] },
  { id: 19, desc: 'energetico lata 250ml', esperados: ['22029900'], proibido: ['9022'] },
  { id: 20, desc: 'pao frances', esperados: ['19059090'], proibido: ['19059010'] },
  { id: 21, desc: 'pao de forma tradicional', esperados: ['19059010'], proibido: ['19059090'] },
  { id: 22, desc: 'frango assado', esperados: ['160232'], proibido: ['0207'] },
  { id: 23, desc: 'peito de frango congelado', esperados: ['02071422', '02071411'], proibido: ['1602'] },
  { id: 24, desc: 'queijo mussarela fatiado', esperados: ['04061010'], proibido: ['040640'] },
  { id: 25, desc: 'leite integral uht 1l', esperados: ['04012010'], proibido: ['0402'] },
  { id: 26, desc: 'arroz branco tipo 1 5kg', esperados: ['10063021'], proibido: ['1104'] },
  { id: 27, desc: 'oleo de soja refinado 900ml', esperados: ['15079011'], proibido: ['1516'] },
  { id: 28, desc: 'gasolina comum', esperados: ['27101259'], proibido: ['9607'] },
  { id: 29, desc: 'oleo lubrificante motor 5w30', esperados: ['27101932'], proibido: ['1516'] },
  { id: 30, desc: 'bateria automotiva 60ah', esperados: ['85071090'], proibido: ['8549'] },
  { id: 31, desc: 'acumulador eletrico', esperados: ['85078000'], proibido: ['9503'] },
  { id: 32, desc: 'pneu passeio aro 15', esperados: ['40111000'], proibido: ['4012'] },
  { id: 33, desc: 'shampoo anticaspa 200ml', esperados: ['33051000'], proibido: ['8516'] },
  { id: 34, desc: 'dipirona sodica 500mg comprimido', esperados: ['30049099', '30049069', '3004'], proibido: ['2933'] },
  { id: 35, desc: 'racao seca para caes adultos', esperados: ['23091000'], proibido: ['230990'] },
];

test('H2-1 (Golden Set Completo — 35/35 itens): zero misses NONE, zero erros grosseiros e >= 33/35 acertos', () => {
  let acertos = 0;
  let misses = 0;
  const falhas = [];

  for (const item of GOLDEN_SET_35) {
    const res = classify(item.desc, ds, { top: 6 });
    const top1 = res.candidates[0];
    if (!top1) {
      misses++;
      falhas.push(`#${item.id} "${item.desc}": NONE (0 candidatos)`);
      continue;
    }

    assert.ok(ds.byD8.has(top1.rec.d8), `NCM ${top1.rec.d8} deve existir em ds.byD8`);
    for (const c of res.candidates) {
      assert.ok(ds.byD8.has(c.rec.d8), `Candidato ${c.rec.d8} deve existir em ds.byD8`);
    }

    const acertou = item.esperados.some((esp) => top1.rec.d8.startsWith(esp));
    const erroProibido = item.proibido.some((pro) => top1.rec.d8.startsWith(pro));
    assert.equal(
      erroProibido,
      false,
      `#${item.id} "${item.desc}" caiu em NCM proibido/absurdo: ${top1.rec.d8} (${top1.rec.desc})`,
    );

    if (acertou) {
      acertos++;
    } else {
      falhas.push(`#${item.id} "${item.desc}" -> ${top1.rec.d8} (esperado ${item.esperados.join('|')})`);
    }
  }

  console.log(`Golden Set H2-1: ${acertos}/35 acertos, ${misses} misses NONE`);
  assert.equal(misses, 0, `Não pode haver nenhum miss NONE: ${falhas.join(' ; ')}`);
  assert.ok(
    acertos >= 33,
    `Golden Set exigido >= 33/35, obteve ${acertos}/35. Falhas: ${falhas.join(' ; ')}`,
  );

  // Validações explícitas exigidas pela especificação H2-1
  const fioSimples = classify('fios de cobre', ds, { top: 6 }).candidates[0];
  assert.equal(fioSimples.rec.d8, '85444900');
  assert.ok(fioSimples.rec.cest.includes('12.007.00'), '8544.49.00 deve portar CEST 12.007.00');

  const fioFlex = classify('fio de cobre flexivel 2,5mm', ds, { top: 6 }).candidates[0];
  assert.equal(fioFlex.rec.d8, '85444900');
  assert.ok(fioFlex.rec.cest.includes('12.007.00'));

  const eletroduto = classify('eletroduto corrugado pvc', ds, { top: 6 }).candidates[0];
  assert.ok(eletroduto.rec.d8.startsWith('3917'));

  const disjuntor = classify('disjuntor unipolar 20a', ds, { top: 6 }).candidates[0];
  assert.equal(disjuntor.rec.d8, '85362000');

  const gasolina = classify('gasolina comum', ds, { top: 6 }).candidates[0];
  assert.equal(gasolina.rec.d8, '27101259');

  const shampoo = classify('shampoo anticaspa 200ml', ds, { top: 6 }).candidates[0];
  assert.equal(shampoo.rec.d8, '33051000');

  const acumulador = classify('acumulador eletrico', ds, { top: 6 }).candidates[0];
  assert.equal(acumulador.rec.d8, '85078000');
  assert.ok(acumulador.rec.cest.includes('21.039.00'), '8507.80.00 deve portar CEST 21.039.00');

  const cerveja = classify('cerveja de malte', ds, { top: 6 }).candidates[0];
  assert.equal(cerveja.rec.d8, '22030000');

  const pao = classify('pao frances', ds, { top: 6 }).candidates[0];
  assert.equal(pao.rec.d8, '19059090');
  assert.equal(consultarMvaStPr({ ncm: '19059090', dataFatoGerador: '2026-12-02' }).sujeitoSt, false);

  const frango = classify('frango assado', ds, { top: 6 }).candidates[0];
  assert.ok(frango.rec.d8.startsWith('160232'));
});

test('H2-2 (Anti-Overfitting — 10 variações reais inéditas de NF-e)', () => {
  const variacoes = [
    { desc: 'CABO FLEXIVEL 750V 2,5MM PRETO ROLO 100M', esperados: ['85444900'] },
    { desc: 'DISJUNTOR DIN MONOPOLAR 16A CURVA C', esperados: ['85362000'] },
    { desc: 'GASOLINA ADITIVADA POSTO', esperados: ['27101259'] },
    { desc: 'XAMPU ANTICASPA 400ML', esperados: ['33051000'] },
    { desc: 'CERVEJA PILSEN LATA 350ML', esperados: ['22030000'] },
    { desc: 'TUBO PVC SOLDAVEL MARROM 25MM', esperados: ['39172300', '3917'] },
    { desc: 'CONDUITE CORRUGADO AMARELO 25MM', esperados: ['39172300', '39173229', '3917'] },
    { desc: 'BATERIA AUTOMOTIVA MOURA 60AH 12V', esperados: ['85071090', '850710'] },
    { desc: 'PAO FRANCES DE SAL KG', esperados: ['19059090'] },
    { desc: 'RACAO PREMIUM CACHORRO 15KG', esperados: ['23091000'] },
  ];

  for (const v of variacoes) {
    const res = classify(v.desc, ds, { top: 6 });
    const top1 = res.candidates[0];
    assert.ok(top1, `"${v.desc}" deve retornar candidatos`);
    assert.ok(ds.byD8.has(top1.rec.d8), `NCM ${top1.rec.d8} deve existir em ds.byD8`);
    assert.ok(
      v.esperados.some((esp) => top1.rec.d8.startsWith(esp)),
      `Variação "${v.desc}" obteve ${top1.rec.d8} (${top1.rec.desc}), esperava ${v.esperados.join('|')}`,
    );
  }
});

test('H2-3 (cBenef real + Rejeição 928 + SC N12-85..98 + DEP-1 + DEP-6 + Performance < 50ms/item)', async () => {
  const codigosOficiaisPr = new Set(cbenefPrJson.itens.map((i) => i.codigo));

  // 1. Regime Normal PR (LP / LR) em Cesta Básica PR sem ST -> CST 20 + cBenef PR820011 + EFD E115
  for (const caso of [
    { desc: 'PAO FRANCES', ncmAtual: '19059010', esperadoNcm: '19059090', atividade: 'padaria' },
    { desc: 'ARROZ BRANCO TIPO 1 5KG', ncmAtual: '10063021', esperadoNcm: '10063021', atividade: 'supermercado' },
    { desc: 'OLEO DE SOJA REFINADO 900ML', ncmAtual: '15079011', esperadoNcm: '15079011', atividade: 'supermercado' },
  ]) {
    const resNormal = gerarSugestoesClassificacaoDeterministica(
      {
        descricao: caso.desc,
        ncmAtual: caso.ncmAtual,
        atividade: caso.atividade,
        regimeTributario: 'presumido',
        crt: '3',
        ufOrigem: 'PR',
        ufDestino: 'PR',
        finalidade: 'revenda',
        reforma,
      },
      ds,
    );
    const cand = resNormal.candidatos.find((c) => c.ncm === caso.esperadoNcm);
    assert.ok(cand, `Candidato ${caso.esperadoNcm} ausente para ${caso.desc}`);
    assert.equal(cand.cstCsosnSaidaSugerido, '20');
    assert.equal(cand.cBenefSugerido, 'PR820011');
    assert.ok(codigosOficiaisPr.has(cand.cBenefSugerido), 'cBenef PR deve constar na Tabela 5.2');
    assert.equal(cand.ajusteEfdCbenef?.registro, 'E115');
    assert.match(cand.instrucaoEfdE115 || '', /E115.*PR820011/);
    assert.ok(Array.isArray(cand.opcoesCbenef) && cand.opcoesCbenef.length >= 2);
  }

  // Leite UHT 04012010 possui ST na tabela PR (CEST 17.016.00): respeita Rejeição 928 (CST 60 -> SEM_CBENEF)
  const resLeite = gerarSugestoesClassificacaoDeterministica(
    {
      descricao: 'LEITE INTEGRAL UHT 1L',
      ncmAtual: '04012010',
      atividade: 'supermercado',
      regimeTributario: 'presumido',
      crt: '3',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      finalidade: 'revenda',
      reforma,
    },
    ds,
  );
  const candLeite = resLeite.candidatos.find((c) => c.ncm === '04012010');
  assert.ok(candLeite);
  assert.equal(candLeite.cstCsosnSaidaSugerido, '60');
  assert.equal(candLeite.cBenefSugerido, 'SEM_CBENEF');

  // 2. Simples Nacional (CRT 1) e MEI (CRT 4): SEM_CBENEF e sem 000001 silencioso (DEP-6)
  for (const reg of [
    { regime: 'simples', crt: '1' },
    { regime: 'mei', crt: '4' },
  ]) {
    const resSn = gerarSugestoesClassificacaoDeterministica(
      {
        descricao: 'PAO FRANCES',
        ncmAtual: '19059010',
        regimeTributario: reg.regime,
        crt: reg.crt,
        ufOrigem: 'PR',
        ufDestino: 'PR',
        reforma,
      },
      ds,
    );
    const candSn = resSn.candidatos.find((c) => c.ncm === '19059090');
    assert.ok(candSn);
    assert.equal(candSn.cstCsosnSaidaSugerido, '102');
    assert.equal(candSn.cBenefSugerido, 'SEM_CBENEF');
    assert.ok(!candSn.opcoesIbsCbs.some((o) => o.cClassTrib === '000001'));
  }

  // 3. Rejeição 928: Normal CST 60 (ST) e CST 00 (tributado integral) permanecem SEM_CBENEF
  const resSt = gerarSugestoesClassificacaoDeterministica(
    {
      descricao: 'CERVEJA DE MALTE',
      ncmAtual: '22030000',
      regimeTributario: 'real',
      crt: '3',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      reforma,
    },
    ds,
  );
  const candSt = resSt.candidatos.find((c) => c.ncm === '22030000');
  assert.ok(candSt);
  assert.equal(candSt.cstCsosnSaidaSugerido, '60');
  assert.equal(candSt.cBenefSugerido, 'SEM_CBENEF');

  const resIntegral = gerarSugestoesClassificacaoDeterministica(
    {
      descricao: 'CAMISETA MASCULINA DE ALGODAO MALHA',
      ncmAtual: '61091000',
      regimeTributario: 'presumido',
      crt: '3',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      reforma,
    },
    ds,
  );
  const candIntegral = resIntegral.candidatos.find((c) => c.ncm === '61091000');
  assert.ok(candIntegral);
  assert.equal(candIntegral.cstCsosnSaidaSugerido, '00');
  assert.equal(candIntegral.cBenefSugerido, 'SEM_CBENEF');

  // 4. Santa Catarina (SC): N12-85 / N12-98 e bloqueio em CST 00/10/60
  const resSc = gerarSugestoesClassificacaoDeterministica(
    {
      descricao: 'PAO FRANCES',
      ncmAtual: '19059090',
      regimeTributario: 'presumido',
      crt: '3',
      ufOrigem: 'SC',
      ufDestino: 'SC',
      reforma,
    },
    ds,
  );
  assert.equal(resSc.candidatos[0].cBenefSugerido, 'SEM_CBENEF');
  assert.equal(resSc.candidatos[0].validacaoCbenefMultiUf?.ufEmitente, 'SC');
  const scValido = validarCbenefMultiUf({ ufEmitente: 'SC', cstIcms: '20', cBenef: 'SC800001' });
  assert.equal(scValido.valido, true);
  const scInvalido = validarCbenefMultiUf({ ufEmitente: 'SC', cstIcms: '20', cBenef: 'PR820011' });
  assert.equal(scInvalido.bloqueado, true);
  assert.equal(scInvalido.codigoRegraViolada, 'N12-98');

  // 5. DEP-1 estático em glossario-nesh-comercial.ts e sugestor-classificacao.ts
  for (const rel of [
    'lib/fiscal/glossario-nesh-comercial.ts',
    'lib/fiscal/sugestor-classificacao.ts',
  ]) {
    const src = await fs.readFile(path.join(process.cwd(), rel), 'utf8');
    assert.ok(!/from\s+['"]node:/.test(src), `${rel} viola DEP-1 importando node:*`);
    assert.ok(
      !/from\s+['"](?:@\/|\.\.\/)*(?:components|app)\//.test(src),
      `${rel} viola DEP-1 importando UI/app`,
    );
  }

  // 6. Performance < 50ms/item em lote de 50 itens (classify + sugestor)
  classify('AQUECIMENTO CACHE GOLDEN', ds, { top: 6 });
  gerarSugestoesClassificacaoDeterministica(
    {
      descricao: 'AQUECIMENTO SUGESTOR',
      regimeTributario: 'presumido',
      ufOrigem: 'PR',
      ufDestino: 'PR',
    },
    ds,
  );
  const t0 = performance.now();
  for (let i = 0; i < 50; i++) {
    const desc = GOLDEN_SET_35[i % GOLDEN_SET_35.length].desc;
    const c = classify(desc, ds, { top: 6 });
    assert.ok(c.candidates.length >= 1);
    const s = gerarSugestoesClassificacaoDeterministica(
      {
        descricao: desc,
        regimeTributario: i % 2 === 0 ? 'presumido' : 'simples',
        crt: i % 2 === 0 ? '3' : '1',
        ufOrigem: 'PR',
        ufDestino: 'PR',
      },
      ds,
    );
    assert.ok(s.candidatos.length >= 1);
  }
  const mediaMs = (performance.now() - t0) / 50;
  console.log(`H2-3 latência média (classify + sugestor em 50 itens): ${mediaMs.toFixed(2)} ms/item`);
  assert.ok(mediaMs < 50, `Latência média excedeu 50ms/item: ${mediaMs.toFixed(2)} ms`);
});
