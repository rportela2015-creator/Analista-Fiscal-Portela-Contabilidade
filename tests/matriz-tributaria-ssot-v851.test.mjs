import { readFileSync as __readFileSync } from 'node:fs';
const __pkgVersion = JSON.parse(__readFileSync('package.json', 'utf8')).version;
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { loadDataset, loadReforma } from '../lib/data.ts';
import {
  REGEX_CST_IPI_OFICIAL,
  detectarMonofasiaPisCofins,
  listarOpcoesTributacaoSaida,
  resolverTributacaoSaida,
} from '../lib/fiscal/matriz-tributaria-saida.ts';
import { parameterize } from '../lib/parametrizacao.ts';
import { determinarCfop } from '../lib/cfop-resolver.ts';
import { montarXml } from '../lib/xml.ts';
import { mapearCamposLegais } from '../lib/relatorio-erp.ts';
import { PORTELA_VERSION } from '../lib/relatorio-header.ts';
import { consultarMvaStPr } from '../lib/engine/tabelas-pr.ts';
import { verificarExclusaoStPr } from '../lib/engine/matriz-icms-pr.ts';
import { projetarParametrizacaoSaidaDeEntrada } from '../lib/fiscal/sentido-documento.ts';
import { gerarSugestoesClassificacaoDeterministica } from '../lib/fiscal/sugestor-classificacao.ts';
import { sugerirReforma } from '../lib/reforma.ts';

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

function getXmlField(xmlRes, grpRe, tagName) {
  for (const b of xmlRes.campos) {
    if (grpRe && !grpRe.test(b.tag) && !grpRe.test(b.grupo)) continue;
    for (const c of b.campos) {
      if (c.tag === tagName) return c.valor;
    }
  }
  return '';
}

test('H1-1 (Convergência 160/160 cenários): matriz SSOT alinha CFOP, ICMS, IPI, PIS/COFINS e IS em 5 itens x 4 regimes x 4 operações x 2 anos', () => {
  const itens = [
    { nome: 'cerveja de malte', ncm: '22030000' },
    { nome: 'fio de cobre 2,5mm', ncm: '85444900' },
    { nome: 'camera de seguranca', ncm: '85258929' },
    { nome: 'pao frances', ncm: '19059090' },
    { nome: 'acumulador eletrico', ncm: '85078000' },
  ];

  const regimes = [
    { id: 'SN', paramReg: 'simples', crt: '1', empReg: 'simples_nacional' },
    { id: 'MEI', paramReg: 'simples', crt: '4', empReg: 'mei' },
    { id: 'LP', paramReg: 'presumido', crt: '3', empReg: 'lucro_presumido' },
    { id: 'LR', paramReg: 'real', crt: '3', empReg: 'lucro_real' },
  ];

  const ops = [
    { id: 'INT_PR', operacao: 'interna', ufD: 'PR', fin: 'comercializacao', indFinal: 0, ieDest: '1234567890', contrib: true, prod: false },
    { id: 'INTER_CONTRIB', operacao: 'interestadual', ufD: 'SP', fin: 'comercializacao', indFinal: 0, ieDest: '1234567890', contrib: true, prod: false },
    { id: 'INTER_PF', operacao: 'interestadual', ufD: 'SP', fin: 'consumo', indFinal: 1, ieDest: '', contrib: false, prod: false },
    { id: 'PROD_PROPRIA', operacao: 'interna', ufD: 'PR', fin: 'industrializacao', indFinal: 0, ieDest: '1234567890', contrib: true, prod: true },
  ];

  let count = 0;
  for (const item of itens) {
    const rec = ds.byD8.get(item.ncm);
    assert.ok(rec, `NCM ${item.ncm} deve existir no dataset`);
    const mvaPr = consultarMvaStPr({ ncm: item.ncm, dataFatoGerador: '2026-12-02' });
    const exclPr = verificarExclusaoStPr(item.ncm, undefined, '2026-12-02');
    const stReal = !exclPr.excluidoDaSt && Boolean(mvaPr.sujeitoSt);

    for (const ano of [2026, 2027]) {
      for (const reg of regimes) {
        for (const op of ops) {
          count += 1;
          const ssot = resolverTributacaoSaida({
            ncm: item.ncm,
            descricao: item.nome,
            regime: reg.empReg,
            crt: reg.crt,
            ufOrigem: 'PR',
            ufDestino: op.ufD,
            operacao: op.operacao,
            finalidade: op.fin,
            producaoPropria: op.prod,
            destinatarioContribuinte: op.contrib,
            temSt: stReal,
            ipiAliquotaPct: rec.ipi,
            ipiNt: rec.ipi_nt === 1,
            anoBase: ano,
            sujeitoImpostoSeletivo: rec.is === 1,
          });

          const prm = parameterize(rec, ds, {
            operacao: op.operacao,
            regime: reg.paramReg,
            crt: reg.crt,
            finalidade: op.fin,
            ufOrigem: 'PR',
            ufDestino: op.ufD,
            st: stReal,
            destinatarioContribuinte: op.contrib,
            producaoPropria: op.prod,
            anoBase: ano,
          });

          const cfopResolver = determinarCfop({
            natureza: 'saida',
            operacao: op.operacao,
            finalidade: op.fin,
            cst: ssot.cstOuCsosnIcms,
            temSt: stReal,
            destinatarioContribuinte: op.contrib,
            producaoPropria: op.prod,
          });

          const xml = montarXml({
            cnpj: '11222333000181',
            ie: '9012345678',
            municipioIbge: '4106902',
            ufEmi: 'PR',
            regime: reg.paramReg,
            crt: reg.crt,
            modelo: '55',
            operacao: op.operacao,
            finalidade: op.fin,
            ufDest: op.ufD,
            cnpjDest: op.indFinal ? '12345678909' : '22333444000199',
            ieDest: op.ieDest,
            tpAmb: '2',
            finNFe: '1',
            indFinal: op.indFinal,
            indPres: '1',
            modFrete: '0',
            st: stReal,
            beneficiado: false,
            industrial: false,
            nbs: '',
            cClassTribForcado: '',
            cClassTribRegForcado: '',
            regApIBSCBSSN: '',
            cClassReferenciada: '',
            tpNFCredito: '',
            tpNFDebito: '',
            anoReforma: ano,
          }, ds, reforma, rec);

          const sentido = projetarParametrizacaoSaidaDeEntrada(
            {
              ncm: item.ncm,
              cest: item.ncm === '19059090' ? undefined : mvaPr.cestTabela || '',
              cfopEntrada: stReal ? '1403' : '1102',
              dataFatoGerador: `${ano}-06-15`,
              stAplicada: stReal,
              finalidade: op.fin,
            },
            {
              cnpj: '11222333000181',
              uf: 'PR',
              regimeTributario: reg.empReg,
              crt: reg.crt,
              operacaoInterestadualSaida: op.operacao === 'interestadual',
              ufDestinoSaida: op.ufD,
              destinatarioContribuinte: op.contrib,
              producaoPropria: op.prod,
            }
          );

          const relCampos = mapearCamposLegais(
            {
              cProd: 'P1',
              xProd: item.nome,
              ncm: item.ncm,
              cest: stReal ? mvaPr.cestTabela || '' : '',
              cfop: prm.cfops[0]?.c,
              cstIcms: ssot.ehSimplesOuMei ? undefined : ssot.cstOuCsosnIcms,
              csosn: ssot.ehSimplesOuMei ? ssot.cstOuCsosnIcms : undefined,
              cstIpi: ssot.cstIpi,
              cstPis: ssot.cstPisCofins,
              isTributa: rec.is === 1,
            },
            {
              emitente: { regime: reg.paramReg, crt: reg.crt, uf: 'PR' },
              destinatario: { uf: op.ufD, ie: op.ieDest, indIEDest: op.contrib ? '1' : '9' },
              operacao: { tipo: op.operacao, finalidade: op.fin, anoReforma: ano },
            }
          );

          const xmlCfop = getXmlField(xml, /prod/i, 'CFOP');
          const xmlIcms = getXmlField(xml, /ICMS/i, 'CSOSN') || getXmlField(xml, /ICMS/i, 'CST');
          const xmlPis = getXmlField(xml, /PIS/i, 'PIS/CST');
          const xmlIbs = getXmlField(xml, /IBSCBS/i, 'CST');
          const xmlCClass = getXmlField(xml, /IBSCBS/i, 'cClassTrib');
          const xmlHasIs = xml.campos.some((b) => b.tag === 'IS');

          const paramCfop = prm.cfops[0]?.c || '';
          const paramIcms = (prm.blocks.find((b) => /ICMS/.test(b.titulo))?.codigo || '').replace(/\D/g, '');
          const paramIpi = /\b(\d+)\b/.exec(prm.blocks.find((b) => /^IPI$/.test(b.titulo))?.codigo || '')?.[1] || '';
          const paramPis = (/CST (\d{2})/.exec(prm.blocks.find((b) => /PIS/.test(b.titulo))?.codigo || '') || [])[1] || '';

          const relCfop = relCampos.find((c) => c.tagXml === 'prod/CFOP')?.codigo;
          const relIcms = relCampos.find((c) => c.tagXml.startsWith('ICMS/'))?.codigo;
          const relIpi = relCampos.find((c) => c.tagXml === 'IPI/CST')?.codigo;
          const relPis = relCampos.find((c) => c.tagXml.includes('PIS/CST'))?.codigo;

          const ctxId = `${item.ncm}|${ano}|${reg.id}|${op.id}`;
          // CFOP 100% convergente
          assert.equal(paramCfop, ssot.cfop, `${ctxId} parameterize CFOP`);
          assert.equal(cfopResolver, ssot.cfop, `${ctxId} cfop-resolver`);
          assert.equal(xmlCfop, ssot.cfop, `${ctxId} xml CFOP`);
          assert.equal(sentido.cfopSaidaProjetado, ssot.cfop, `${ctxId} sentido CFOP`);
          assert.equal(relCfop, ssot.cfop, `${ctxId} relatorio CFOP`);

          // ICMS 100% convergente (2d Normal, 3d SN/MEI)
          assert.equal(paramIcms, ssot.cstOuCsosnIcms, `${ctxId} param ICMS`);
          assert.equal(xmlIcms, ssot.cstOuCsosnIcms, `${ctxId} xml ICMS`);
          assert.equal(sentido.cstCsosnSaidaProjetado, ssot.cstOuCsosnIcms, `${ctxId} sentido ICMS`);
          assert.equal(relIcms, ssot.cstOuCsosnIcms, `${ctxId} relatorio ICMS`);
          if (!ssot.ehSimplesOuMei) {
            assert.equal(ssot.cstOuCsosnIcms.length, 2, `${ctxId} Normal deve ter 2 dígitos`);
          } else {
            assert.equal(ssot.cstOuCsosnIcms.length, 3, `${ctxId} SN/MEI deve ter 3 dígitos`);
          }

          // IPI sempre 2 dígitos válidos
          assert.ok(REGEX_CST_IPI_OFICIAL.test(ssot.cstIpi), `${ctxId} CST IPI inválido: ${ssot.cstIpi}`);
          assert.equal(paramIpi, ssot.cstIpi, `${ctxId} param IPI`);
          assert.equal(relIpi, ssot.cstIpi, `${ctxId} relatorio IPI`);
          if (!ssot.ehSimplesOuMei) {
            assert.equal(getXmlField(xml, /IPI/i, 'CST'), ssot.cstIpi, `${ctxId} xml IPI`);
          }

          // PIS/COFINS 100% convergente (sem CST 13)
          assert.notEqual(ssot.cstPisCofins, '13');
          assert.equal(paramPis, ssot.cstPisCofins, `${ctxId} param PIS`);
          assert.equal(xmlPis, ssot.cstPisCofins, `${ctxId} xml PIS`);
          assert.equal(relPis, ssot.cstPisCofins, `${ctxId} relatorio PIS`);

          // IS: nunca em 2026; presente em 2027 para sujeitos (ex.: cerveja)
          assert.equal(xmlHasIs, ano >= 2027 && rec.is === 1, `${ctxId} xml <IS> ano`);

          // IBS/CBS: nunca 811003 nem 000001 silencioso no Simples/MEI
          if (ssot.ehSimplesOuMei) {
            assert.notEqual(xmlIbs, '811');
            assert.notEqual(xmlCClass, '811003');
            assert.notEqual(xmlCClass, '000001');
          }
        }
      }
    }
  }
  assert.equal(count, 160, 'Deve cobrir todos os 160 cenários');

  // Sugestor também converge com o SSOT em cenários representativos
  const sugFio = gerarSugestoesClassificacaoDeterministica({
    descricao: 'fio de cobre flexivel',
    ncmAtual: '85444900',
    regimeTributario: 'simples',
    ufOrigem: 'PR',
    ufDestino: 'PR',
  }, ds);
  const candFio = sugFio.candidatos.find((c) => c.ncm === '85444900');
  if (candFio) {
    assert.equal(candFio.cfopSaidaSugerido, '5405');
    assert.equal(candFio.cstCsosnSaidaSugerido, '500');
  }
});

test('H1-2 (Casos reais): Fio de Cobre, Cerveja, Pão Francês (19059090 sem ST), PF 6108, ST 6405 e v8.8.0', () => {
  assert.strictEqual(PORTELA_VERSION, `v${__pkgVersion}`);
  assert.match(PORTELA_VERSION, /^v\d+\.\d+\.\d+$/);

  // Pão francês 19059090 sem CEST de salgadinho NÃO é ST no PR
  const mvaPao = consultarMvaStPr({ ncm: '19059090', dataFatoGerador: '2026-12-02' });
  assert.equal(mvaPao.sujeitoSt, false, 'Pão francês 19059090 sem CEST de salgadinho não deve herdar ST');
  const mvaSalgadinho = consultarMvaStPr({ ncm: '19059090', cest: '1703100', dataFatoGerador: '2026-12-02' });
  assert.equal(mvaSalgadinho.sujeitoSt, true, '19059090 com CEST 1703100 de salgadinho mantém ST');

  const fioSn = resolverTributacaoSaida({
    ncm: '85444900',
    regime: 'simples',
    crt: '1',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    temSt: true,
    anoBase: 2026,
  });
  assert.equal(fioSn.cfop, '5405');
  assert.equal(fioSn.cstOuCsosnIcms, '500');
  assert.equal(fioSn.cstIpi, '53');
  assert.equal(fioSn.cstPisCofins, '49');

  const cervejaSn = resolverTributacaoSaida({
    ncm: '22030000',
    regime: 'simples',
    crt: '1',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    temSt: true,
    sujeitoImpostoSeletivo: true,
    anoBase: 2026,
  });
  assert.equal(cervejaSn.cfop, '5405');
  assert.equal(cervejaSn.cstOuCsosnIcms, '500');
  assert.equal(cervejaSn.cstIpi, '53');
  assert.equal(cervejaSn.cstPisCofins, '04');
  assert.ok(cervejaSn.orientacaoPisCofins.includes('PGDAS-D'));
  assert.equal(cervejaSn.exigirBlocoIsXml, false);
  assert.ok(detectarMonofasiaPisCofins('22030000').ehMonofasico);

  // PF sem ST -> 6108; ST substituído (B2B e PF) -> 6405; Produção própria -> 5101 / 6101 / 6107
  assert.equal(resolverTributacaoSaida({ ncm: '19059090', regime: 'simples', ufOrigem: 'PR', ufDestino: 'SP', destinatarioContribuinte: false, temSt: false }).cfop, '6108');
  assert.equal(resolverTributacaoSaida({ ncm: '85444900', regime: 'simples', ufOrigem: 'PR', ufDestino: 'SP', destinatarioContribuinte: false, temSt: true }).cfop, '6405');
  assert.equal(resolverTributacaoSaida({ ncm: '85444900', regime: 'presumido', ufOrigem: 'PR', ufDestino: 'SP', destinatarioContribuinte: true, temSt: true }).cfop, '6405');
  assert.equal(resolverTributacaoSaida({ ncm: '19059090', regime: 'presumido', ufOrigem: 'PR', ufDestino: 'PR', producaoPropria: true }).cfop, '5101');
  assert.equal(resolverTributacaoSaida({ ncm: '19059090', regime: 'presumido', ufOrigem: 'PR', ufDestino: 'SP', producaoPropria: true, destinatarioContribuinte: true }).cfop, '6101');
  assert.equal(resolverTributacaoSaida({ ncm: '19059090', regime: 'presumido', ufOrigem: 'PR', ufDestino: 'SP', producaoPropria: true, destinatarioContribuinte: false }).cfop, '6107');

  // MEI CRT 4 jamais sugere 101 ou 201 mesmo como opção secundária
  const opcoesMei = listarOpcoesTributacaoSaida({ ncm: '19059090', regime: 'mei', crt: '4', ufOrigem: 'PR', ufDestino: 'SP', destinatarioContribuinte: true });
  assert.ok(!opcoesMei.icms.some((o) => o.codigo === '101' || o.codigo === '201'));

  // reforma.ts para Simples Nacional nunca emite 811003 nem "Desenquadramento do Simples Nacional"
  const recCerv = ds.byD8.get('22030000');
  const refCervSn = sugerirReforma(reforma, recCerv, { operacao: 'interna', regime: 'simples', finalidade: 'comercializacao' }, 2026, 'cerveja de malte', { cst: '04' });
  assert.equal(refCervSn.cbsibs.length, 0);
  assert.ok(!refCervSn.falta.some((f) => f.includes('811003') || f.includes('Desenquadramento do Simples Nacional')));
});

test('H1-3 (Guardas DEP-1 / DEP-6): módulo SSOT isomórfico e código livre de padrões espúrios', async () => {
  const ssotSrc = await fs.readFile(path.join(process.cwd(), 'lib', 'fiscal', 'matriz-tributaria-saida.ts'), 'utf8');
  assert.ok(!/from\s+['"]node:|from\s+['"]@\/components|from\s+['"]@\/app/.test(ssotSrc), 'DEP-1 violado em matriz-tributaria-saida.ts');

  const paramSrc = await fs.readFile(path.join(process.cwd(), 'lib', 'parametrizacao.ts'), 'utf8');
  assert.ok(!/'999'|'000'/.test(paramSrc) || !/CST IPI 999|CST 13/.test(paramSrc), 'CST IPI 999 e CST 13 banidos de parametrizacao.ts');
  assert.ok(!/CST 13/.test(paramSrc));

  const xmlSrc = await fs.readFile(path.join(process.cwd(), 'lib', 'xml.ts'), 'utf8');
  assert.ok(xmlSrc.includes('REGEX_CST_IPI_OFICIAL'));
});
