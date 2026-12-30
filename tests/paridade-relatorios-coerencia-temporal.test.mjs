/**
 * Suíte de Regressão: Fonte Única de Projeção de Relatórios, Guardas de Coerência,
 * Temporalidade/Regime (2026 | 01-02/2027 | 03/2027+ | 2029-2033) e Reconciliação CPC 16.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mods } from 'ncm:libs';
import {
  resolverVigenciaReforma,
  resolverRegApIbsCbsSn,
  normalizarContextoTemporalRegime,
  formatarSeloContextoTemporal,
} from '../lib/fiscal/contexto-temporal-regime.ts';
import {
  construirItemDePara,
  consolidarRelatorioDePara,
  avaliarGuardasCoerenciaItem,
  avaliarGuardasCoerenciaRelatorio,
  projetarEspelhoItemRelatorio,
  projetarEspelhoRelatorioConsolidado,
  fromAuditoriaEntrada,
  fromParametrizacaoErp,
  ErroBloqueioCoerenciaFiscal,
} from '../lib/fiscal/de-para/index.ts';
import {
  consolidarCustosEntradaCPC16,
  projetarEspelhoCustoConsolidadoCpc16,
  validarCoerenciaTotaisCpc16,
  validarCoerenciaTotaisCpc16Generico,
  gerarRelatorioCustosDocumentoHtml,
} from '../lib/custos.ts';
import {
  gerarCsvDeParaAuditoria,
  gerarCsvCargaErpDePara,
  gerarJsonRelatorioDePara,
} from '../lib/relatorio-de-para-csv.ts';
import { gerarHtmlRelatorioDePara } from '../lib/relatorio-de-para-html.ts';
import { gerarTxtRelatorioDePara } from '../lib/relatorio-de-para-txt.ts';
import {
  gerarRelatorioErpResumidoHtml,
  gerarRelatorioErpResumidoTxt,
  gerarRelatorioErpDetalhadoHtml,
  gerarRelatorioErpDetalhadoTxt,
  gerarRelatorioErpCsv,
} from '../lib/relatorio-erp.ts';
import { POST as postAuditoriaRelatorio } from '../app/api/auditoria-relatorio/route.ts';
import { POST as postParametrizacaoRelatorio } from '../app/api/parametrizacao-relatorio/route.ts';
import { POST as postMotorV4, GET as getMotorV4 } from '../app/api/motor-v4/route.ts';
import { POST as postAuditoriaEntrada } from '../app/api/auditoria-entrada/route.ts';
import {
  salvarCenarioFiscalEmpresa,
  obterCenarioFiscalEmpresa,
} from '../lib/persistencia/cenario-fiscal-server.ts';
import {
  carregarContextoTemporalPrecificacao,
  salvarContextoTemporalPrecificacao,
  carregarAliquotasManuais,
  salvarAliquotasManuais,
  limparAliquotasManuais,
} from '../lib/hooks/useParametrosPrecificacao.ts';
import { resetRtcModeCacheForTests } from '../lib/integracoes/rfb-health.ts';
import { resetRateLimitStore } from '../lib/rate-limit.ts';
import { loadMarcoLegal } from '../lib/marco-legal.ts';

globalThis.fetch = async (u) => {
  let url = String(u);
  if (url.includes('?v=')) url = url.split('?v=')[0];
  const rel = url.replace(/^\//, '');
  const t = await fs.readFile(`${process.cwd()}/public/${rel}`, 'utf8');
  return { ok: true, status: 200, json: async () => JSON.parse(t) };
};

const ds = await mods.data.loadDataset();
await ds.pronto;
const marco = await loadMarcoLegal();
const reforma = await mods.data.loadReforma();

const SNAPSHOT_SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f901234567890abcdef1234567890abcdef';

function criarStorageMock() {
  const store = new Map();
  return {
    get length() {
      return store.size;
    },
    key(i) {
      return Array.from(store.keys())[i] ?? null;
    },
    getItem(k) {
      return store.has(k) ? store.get(k) : null;
    },
    setItem(k, v) {
      store.set(String(k), String(v));
    },
    removeItem(k) {
      store.delete(k);
    },
    clear() {
      store.clear();
    },
  };
}

function criarXmlMinimoNfe() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
  <NFe>
    <infNFe Id="NFe41270312345678000195550010000001231000001234" versao="4.00">
      <ide>
        <cUF>41</cUF>
        <cNF>00000123</cNF>
        <natOp>Venda de mercadoria</natOp>
        <mod>55</mod>
        <serie>1</serie>
        <nNF>123</nNF>
        <dhEmi>2027-03-15T10:30:00-03:00</dhEmi>
        <tpNF>1</tpNF>
        <idDest>1</idDest>
        <cMunFG>4106902</cMunFG>
        <tpImp>1</tpImp>
        <tpEmis>1</tpEmis>
        <tpAmb>1</tpAmb>
        <finNFe>1</finNFe>
        <indFinal>0</indFinal>
        <indPres>1</indPres>
      </ide>
      <emit>
        <CNPJ>12345678000195</CNPJ>
        <xNome>Fornecedor Teste PR Ltda</xNome>
        <enderEmit><UF>PR</UF><xMun>Curitiba</xMun><cMun>4106902</cMun></enderEmit>
        <IE>9012345678</IE>
        <CRT>3</CRT>
      </emit>
      <dest>
        <CNPJ>80815574000157</CNPJ>
        <xNome>Cliente Teste PR Ltda</xNome>
        <enderDest><UF>PR</UF><xMun>Curitiba</xMun><cMun>4106902</cMun></enderDest>
        <indIEDest>1</indIEDest>
        <IE>2140106073</IE>
      </dest>
      <det nItem="1">
        <prod>
          <cProd>P-001</cProd>
          <cEAN>SEM GTIN</cEAN>
          <xProd>ARRUELA DE PLASTICO INDUSTRIAL</xProd>
          <NCM>39269090</NCM>
          <CFOP>5102</CFOP>
          <uCom>UN</uCom>
          <qCom>10.0000</qCom>
          <vUnCom>100.0000</vUnCom>
          <vProd>1000.00</vProd>
          <uTrib>UN</uTrib>
          <qTrib>10.0000</qTrib>
          <vUnTrib>100.0000</vUnTrib>
          <indTot>1</indTot>
        </prod>
        <imposto>
          <ICMS><ICMS00><orig>0</orig><CST>00</CST><modBC>3</modBC><vBC>1000.00</vBC><pICMS>19.50</pICMS><vICMS>195.00</vICMS></ICMS00></ICMS>
          <PIS><PISAliq><CST>01</CST><vBC>805.00</vBC><pPIS>1.65</pPIS><vPIS>13.28</vPIS></PISAliq></PIS>
          <COFINS><COFINSAliq><CST>01</CST><vBC>805.00</vBC><pCOFINS>7.60</pCOFINS><vCOFINS>61.18</vCOFINS></COFINSAliq></COFINS>
        </imposto>
      </det>
      <total>
        <ICMSTot>
          <vBC>1000.00</vBC><vICMS>195.00</vICMS><vICMSDeson>0.00</vICMSDeson>
          <vFCP>0.00</vFCP><vBCST>0.00</vBCST><vST>0.00</vST><vFCPST>0.00</vFCPST>
          <vFCPSTRet>0.00</vFCPSTRet><vProd>1000.00</vProd><vFrete>0.00</vFrete>
          <vSeg>0.00</vSeg><vDesc>0.00</vDesc><vII>0.00</vII><vIPI>0.00</vIPI>
          <vIPIDevol>0.00</vIPIDevol><vPIS>13.28</vPIS><vCOFINS>61.18</vCOFINS>
          <vOutro>0.00</vOutro><vNF>1000.00</vNF>
        </ICMSTot>
      </total>
    </infNFe>
  </NFe>
</nfeProc>`;
}

test('T1 — Fonte única & paridade 100% entre CSV, HTML, TXT, JSON, ERP Resumido/Detalhado, De-Para e CPC 16', async () => {
  const prevDir = process.env.RFB_DATA_DIR;
  const prevProbe = process.env.RTC_LIVE_PROBE;
  delete process.env.RTC_LIVE_PROBE;
  resetRateLimitStore();
  resetRtcModeCacheForTests();
  const dirVazio = await mkdtemp(join(tmpdir(), 'paridade-t1-'));
  process.env.RFB_DATA_DIR = dirVazio;

  try {
    const custosRel = consolidarCustosEntradaCPC16(
      [
        {
          index: 1,
          cProd: 'PERF-01',
          xProd: 'Perfume Eau de Parfum 100ml',
          ncm: '33030010',
          cest: '2000700',
          cfop: '5405',
          uCom: 'UN',
          qCom: 10,
          vUnCom: 100,
          vProd: 1000,
          crtEmitente: '3',
          tributos: {
            orig: 0,
            cstIcms: '00',
            pICMS: 27,
            vICMS: 270,
            vFCPST: 0,
            vPIS: 16.5,
            vCOFINS: 76,
            cstPis: '01',
            cstCofins: '01',
          },
        },
        {
          index: 2,
          cProd: 'PLAST-02',
          xProd: 'Peca Plastica Comercial 3926',
          ncm: '39269090',
          cfop: '5102',
          uCom: 'UN',
          qCom: 5,
          vUnCom: 200,
          vProd: 1000,
          crtEmitente: '3',
          tributos: {
            orig: 0,
            cstIcms: '00',
            pICMS: 19.5,
            vICMS: 195,
            vPIS: 13.28,
            vCOFINS: 61.18,
            cstPis: '01',
            cstCofins: '01',
          },
        },
      ],
      {
        regime: 'real',
        destinacao: 'comercializacao',
        ufOrigem: 'PR',
        ufDestino: 'PR',
        anoBase: 2026,
        dataFatoGerador: '2026-06-15',
      }
    );

    const ctxTemp = normalizarContextoTemporalRegime({
      empresaId: 'emp-portela-pr-01',
      regimeTributario: 'real',
      regApIBSCBSSN: '',
      dataFatoGerador: '2026-06-15',
      snapshotSha256: SNAPSHOT_SHA,
    });

    const item1 = construirItemDePara({
      trilha: 'SAIDA_ERP',
      empresaId: ctxTemp.empresaId,
      regApIBSCBSSN: ctxTemp.regApIBSCBSSN,
      codigoProduto: 'PERF-01',
      descricaoProduto: 'Perfume Eau de Parfum 100ml',
      ncmAtual: '33030010',
      ncmValidoSiscomex: true,
      cestAtual: '2000700',
      cfopAtual: '5405',
      cstOuCsosnAtual: '60',
      regimeTributario: 'real',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      anoCalendario: 2026,
      dataFatoGerador: '2026-06-15',
      custoCpc16: {
        quantidade: custosRel.itens[0].quantidade,
        valorProdutoLiquido: custosRel.itens[0].valorBruto,
        freteNfe: 0,
        seguroNfe: 0,
        outrasDespesasNfe: 0,
        freteCteFob: 0,
        tributosNaoRecuperaveis: {
          ipi: 0,
          icmsSt: 0,
          difalOuAntecipacao: 0,
          ii: 0,
          impostoSeletivo: 0,
          total: custosRel.itens[0].tributosNaoRecuperaveis.total,
        },
        creditosRecuperaveis: {
          icmsProprio: custosRel.itens[0].impostosRecuperaveis.creditoIcms,
          icmsCte: 0,
          icmsTotal: custosRel.itens[0].impostosRecuperaveis.creditoIcms,
          pisCofinsProprio: custosRel.itens[0].impostosRecuperaveis.creditoPisCofins,
          pisCofinsCte: 0,
          pisCofinsTotal: custosRel.itens[0].impostosRecuperaveis.creditoPisCofins,
          ipi: custosRel.itens[0].impostosRecuperaveis.creditoIpi ?? 0,
          ibs: custosRel.itens[0].impostosRecuperaveis.creditoIbs,
          cbs: custosRel.itens[0].impostosRecuperaveis.creditoCbs,
          total: custosRel.itens[0].impostosRecuperaveis.total,
        },
        cmvLiquidoTotal: custosRel.itens[0].custoTotalReal,
        cmvLiquidoUnitario: custosRel.itens[0].custoUnitarioReal,
      },
      marcoLegal: marco,
      reforma,
      ds,
    });

    const item2 = construirItemDePara({
      trilha: 'SAIDA_ERP',
      empresaId: ctxTemp.empresaId,
      regApIBSCBSSN: ctxTemp.regApIBSCBSSN,
      codigoProduto: 'PLAST-02',
      descricaoProduto: 'Peca Plastica Comercial 3926',
      ncmAtual: '39269090',
      ncmValidoSiscomex: true,
      cfopAtual: '5102',
      cstOuCsosnAtual: '00',
      regimeTributario: 'real',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      anoCalendario: 2026,
      dataFatoGerador: '2026-06-15',
      custoCpc16: {
        quantidade: custosRel.itens[1].quantidade,
        valorProdutoLiquido: custosRel.itens[1].valorBruto,
        freteNfe: 0,
        seguroNfe: 0,
        outrasDespesasNfe: 0,
        freteCteFob: 0,
        tributosNaoRecuperaveis: {
          ipi: 0,
          icmsSt: 0,
          difalOuAntecipacao: 0,
          ii: 0,
          impostoSeletivo: 0,
          total: custosRel.itens[1].tributosNaoRecuperaveis.total,
        },
        creditosRecuperaveis: {
          icmsProprio: custosRel.itens[1].impostosRecuperaveis.creditoIcms,
          icmsCte: 0,
          icmsTotal: custosRel.itens[1].impostosRecuperaveis.creditoIcms,
          pisCofinsProprio: custosRel.itens[1].impostosRecuperaveis.creditoPisCofins,
          pisCofinsCte: 0,
          pisCofinsTotal: custosRel.itens[1].impostosRecuperaveis.creditoPisCofins,
          ipi: custosRel.itens[1].impostosRecuperaveis.creditoIpi ?? 0,
          ibs: custosRel.itens[1].impostosRecuperaveis.creditoIbs,
          cbs: custosRel.itens[1].impostosRecuperaveis.creditoCbs,
          total: custosRel.itens[1].impostosRecuperaveis.total,
        },
        cmvLiquidoTotal: custosRel.itens[1].custoTotalReal,
        cmvLiquidoUnitario: custosRel.itens[1].custoUnitarioReal,
      },
      marcoLegal: marco,
      reforma,
      ds,
    });

    const rel = consolidarRelatorioDePara([item1, item2], {
      trilha: 'SAIDA_ERP',
      operacao: {
        empresaId: ctxTemp.empresaId,
        empresaRazaoSocial: 'Portela Teste SA',
        empresaCnpj: '80815574000157',
        regimeTributario: ctxTemp.regimeTributario,
        regApIBSCBSSN: ctxTemp.regApIBSCBSSN,
        ufOrigem: 'PR',
        ufDestino: 'PR',
        anoCalendario: 2026,
        dataFatoGerador: ctxTemp.dataFatoGerador,
        vigencia: ctxTemp.vigencia,
      },
      rastreabilidadeSnapshot: {
        mode: 'snapshot',
        rtcMode: 'snapshot',
        snapshotSha256: SNAPSHOT_SHA,
      },
      custosCpc16: custosRel,
    });

    const esp = projetarEspelhoRelatorioConsolidado(rel);
    assert.equal(esp.contextoTemporal.empresaId, 'emp-portela-pr-01');
    assert.equal(esp.contextoTemporal.vigencia, '2026');
    assert.equal(esp.contextoTemporal.snapshotSha256, SNAPSHOT_SHA);
    assert.equal(esp.itens[0].fecopPrPct, 2, 'Perfume PR (3303.00.10) deve carregar FECOP 2%');
    assert.equal(esp.itens[0].ncm, '33030010');
    assert.equal(esp.itens[0].cmvTotal, custosRel.itens[0].custoTotalReal);
    assert.equal(esp.itens[0].creditosRecuperaveisTotal, custosRel.itens[0].impostosRecuperaveis.total);

    // Emitir todos os formatos
    const csvAud = gerarCsvDeParaAuditoria(rel);
    const csvCarga = gerarCsvCargaErpDePara(rel);
    const htmlDePara = gerarHtmlRelatorioDePara(rel);
    const txtDePara = gerarTxtRelatorioDePara(rel);
    const jsonDePara = gerarJsonRelatorioDePara(rel);

    const payloadErp = {
      contexto: {
        empresaId: ctxTemp.empresaId,
        emitente: {
          nome: 'Portela Teste SA',
          cnpj: '80815574000157',
          uf: 'PR',
          regime: 'real',
          crt: '3',
          regApIBSCBSSN: '',
        },
        destinatario: { uf: 'PR' },
        operacao: {
          tipo: 'interna',
          finalidade: 'comercializacao',
          anoReforma: 2026,
          dataFatoGerador: ctxTemp.dataFatoGerador,
          vigencia: ctxTemp.vigencia,
          snapshotSha256: SNAPSHOT_SHA,
        },
      },
      rastreabilidadeSnapshot: { mode: 'snapshot', snapshotSha256: SNAPSHOT_SHA },
      itens: rel.itens.map((it) => ({
        cProd: it.codigoProduto,
        xProd: it.descricaoProduto,
        ncm: it.ncmRecomendado,
        espelhoRelatorio: it.espelhoRelatorio,
        fecopPrPct: it.espelhoRelatorio?.fecopPrPct,
        custoCpc16: {
          quantidade: it.codigoProduto === 'PERF-01' ? 10 : 5,
          valorProdutoLiquido: 1000,
          freteNfe: 0,
          seguroNfe: 0,
          outrasDespesasNfe: 0,
          freteCteFob: 0,
          tributosNaoRecuperaveis: { ipi: 0, icmsSt: 0, difalOuAntecipacao: 0, ii: 0, impostoSeletivo: 0, total: 0 },
          creditosRecuperaveis: {
            icmsProprio: 0,
            icmsCte: 0,
            icmsTotal: 0,
            pisCofinsProprio: 0,
            pisCofinsCte: 0,
            pisCofinsTotal: 0,
            ipi: 0,
            ibs: 0,
            cbs: 0,
            total: it.espelhoRelatorio?.creditosRecuperaveisTotal ?? 0,
          },
          cmvLiquidoTotal: it.espelhoRelatorio?.cmvTotal ?? 0,
          cmvLiquidoUnitario: it.espelhoRelatorio?.cmvUnitario ?? 0,
        },
      })),
    };

    const erpResHtml = gerarRelatorioErpResumidoHtml(payloadErp);
    const erpResTxt = gerarRelatorioErpResumidoTxt(payloadErp);
    const erpDetHtml = gerarRelatorioErpDetalhadoHtml(payloadErp);
    const erpDetTxt = gerarRelatorioErpDetalhadoTxt(payloadErp);
    const erpCsv = gerarRelatorioErpCsv(payloadErp);
    const cpc16Html = gerarRelatorioCustosDocumentoHtml(custosRel, 'detalhado', {
      contextoTemporal: ctxTemp,
      empresaNome: 'Portela Teste SA',
      empresaCnpj: '80815574000157',
    });

    // Paridade: todos os formatos contêm exatamente o mesmo NCM, xProd, FECOP 2,00% / 2, empresaId, vigência e sha
    const saidasTexto = [
      ['csvAud', csvAud],
      ['csvCarga', csvCarga],
      ['htmlDePara', htmlDePara],
      ['txtDePara', txtDePara],
      ['erpResHtml', erpResHtml],
      ['erpResTxt', erpResTxt],
      ['erpDetHtml', erpDetHtml],
      ['erpDetTxt', erpDetTxt],
      ['erpCsv', erpCsv],
    ];
    for (const [nome, conteudo] of saidasTexto) {
      assert.ok(conteudo.includes('33030010'), `${nome} deve conter NCM 33030010`);
      assert.ok(conteudo.includes('Perfume Eau de Parfum 100ml'), `${nome} deve conter xProd Perfume`);
      assert.ok(conteudo.includes('39269090'), `${nome} deve conter NCM 39269090`);
    }

    for (const [nome, conteudo] of [
      ['htmlDePara', htmlDePara],
      ['txtDePara', txtDePara],
      ['erpResHtml', erpResHtml],
      ['erpResTxt', erpResTxt],
      ['erpDetHtml', erpDetHtml],
      ['erpDetTxt', erpDetTxt],
      ['cpc16Html', cpc16Html],
    ]) {
      assert.ok(conteudo.includes('emp-portela-pr-01'), `${nome} deve propagar empresaId`);
      assert.ok(conteudo.includes('2026-06-15'), `${nome} deve propagar dataFatoGerador`);
      assert.ok(conteudo.includes(SNAPSHOT_SHA), `${nome} deve propagar snapshotSha256`);
    }

    assert.equal(jsonDePara.contextoTemporal.empresaId, 'emp-portela-pr-01');
    assert.equal(jsonDePara.contextoTemporal.vigencia, '2026');
    assert.equal(jsonDePara.espelhoRelatorio.itens[0].fecopPrPct, 2);
    assert.equal(jsonDePara.espelhoRelatorio.itens[0].cmvTotal, custosRel.itens[0].custoTotalReal);

    // Rota /api/auditoria-relatorio?format=json e de-para-json
    for (const fmt of ['json', 'de-para-json']) {
      const res = await postAuditoriaRelatorio(
        new Request(`http://localhost:3000/api/auditoria-relatorio?format=${fmt}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            relatorioDePara: rel,
            empresaId: ctxTemp.empresaId,
            regime: 'real',
            dataFatoGerador: ctxTemp.dataFatoGerador,
            vigencia: ctxTemp.vigencia,
            rastreabilidadeSnapshot: { mode: 'snapshot', snapshotSha256: SNAPSHOT_SHA },
            permitirSimulacaoHardcoded: true,
          }),
        })
      );
      assert.equal(res.status, 200, `format=${fmt} deve retornar 200`);
      assert.equal(res.headers.get('X-Fiscal-Vigencia'), '2026');
      assert.equal(res.headers.get('X-Fiscal-Regime'), 'real');
      assert.equal(res.headers.get('X-Snapshot-Sha256'), SNAPSHOT_SHA);
      const body = await res.json();
      assert.equal(body.contextoTemporal.empresaId, 'emp-portela-pr-01');
      assert.equal(body.espelhoRelatorio.itens[0].ncm, '33030010');
      assert.equal(body.espelhoRelatorio.itens[0].fecopPrPct, 2);
      assert.equal(body.espelhoRelatorio.itens[0].cmvTotal, custosRel.itens[0].custoTotalReal);
    }
  } finally {
    if (prevDir !== undefined) process.env.RFB_DATA_DIR = prevDir;
    else delete process.env.RFB_DATA_DIR;
    if (prevProbe !== undefined) process.env.RTC_LIVE_PROBE = prevProbe;
    else delete process.env.RTC_LIVE_PROBE;
    resetRtcModeCacheForTests();
    resetRateLimitStore();
    await rm(dirVazio, { recursive: true, force: true });
  }
});

test('T2 — Guardas de coerência bloqueiam CONFORME e exportação (HTTP 422) em colisão NCM×CEST, CRT×CST/CSOSN, CFOP×sentido/UF e xProd×NCM', async () => {
  const prevDir = process.env.RFB_DATA_DIR;
  const prevProbe = process.env.RTC_LIVE_PROBE;
  delete process.env.RTC_LIVE_PROBE;
  resetRateLimitStore();
  resetRtcModeCacheForTests();
  const dirVazio = await mkdtemp(join(tmpdir(), 'paridade-t2-'));
  process.env.RFB_DATA_DIR = dirVazio;

  try {
    // Subcaso A: Colisão NCM x CEST (39269090 plástico com CEST 0301001 de bebidas)
    const itemColisao = construirItemDePara({
      trilha: 'SAIDA_ERP',
      codigoProduto: 'COL-1',
      descricaoProduto: 'Caixa Plastica Organizadora',
      ncmAtual: '39269090',
      ncmValidoSiscomex: true,
      cestAtual: '0301001',
      cfopAtual: '5102',
      cstOuCsosnAtual: '00',
      regimeTributario: 'real',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      anoCalendario: 2026,
      marcoLegal: marco,
      reforma,
      ds,
    });
    assert.notEqual(itemColisao.severidade, 'CONFORME', 'Colisão NCM×CEST não pode ser CONFORME');
    const violColisao = avaliarGuardasCoerenciaItem(itemColisao);
    assert.ok(violColisao.some((v) => v.codigo === 'COLISAO_NCM_CEST'));
    const relColisao = consolidarRelatorioDePara([itemColisao], {
      trilha: 'SAIDA_ERP',
      operacao: { regimeTributario: 'real', ufOrigem: 'PR', ufDestino: 'PR', anoCalendario: 2026, dataFatoGerador: '2026-06-15' },
    });
    assert.throws(() => gerarCsvCargaErpDePara(relColisao, { bloquearIncoerencia: true }), ErroBloqueioCoerenciaFiscal);
    const csvBloq = gerarCsvCargaErpDePara(relColisao);
    assert.ok(csvBloq.includes('BLOQUEADO_COERENCIA'));

    // Subcaso B: CRT incompatível com CST/CSOSN em SAIDA_ERP vs A0-07 em ENTRADA_XML
    const itemCrtIncomp = construirItemDePara({
      trilha: 'SAIDA_ERP',
      codigoProduto: 'CRT-1',
      descricaoProduto: 'Peca Metalica',
      ncmAtual: '73181500',
      ncmValidoSiscomex: true,
      cfopAtual: '5102',
      cstOuCsosnAtual: '00',
      regimeTributario: 'simples',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      anoCalendario: 2026,
      marcoLegal: marco,
      reforma,
      ds,
    });
    assert.equal(itemCrtIncomp.severidade, 'BLOQUEANTE');
    assert.ok(avaliarGuardasCoerenciaItem(itemCrtIncomp).some((v) => v.codigo === 'CRT_INCOMPATIVEL_CST_CSOSN'));

    // A0-07: ENTRADA_XML de Simples Nacional comprando de emitente CRT 3 com CST 00 NÃO gera falso bloqueio CRT
    const itemA007 = construirItemDePara({
      trilha: 'ENTRADA_XML',
      codigoProduto: 'A007-1',
      descricaoProduto: 'Parafuso de Aco Sextavado',
      ncmAtual: '73181500',
      ncmValidoSiscomex: true,
      cfopAtual: '1102',
      cstOuCsosnAtual: '00',
      crtEmitente: '3',
      crtDestinatario: '1',
      regimeTributario: 'simples',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      anoCalendario: 2026,
      marcoLegal: marco,
      reforma,
      ds,
    });
    assert.equal(
      avaliarGuardasCoerenciaItem(itemA007, { crtEmitente: '3' }).some((v) => v.codigo === 'CRT_INCOMPATIVEL_CST_CSOSN'),
      false,
      'A0-07: SN comprando de CRT 3 com CST 00 não deve disparar CRT_INCOMPATIVEL_CST_CSOSN'
    );

    // Subcaso C: CFOP incompatível com sentido/UF
    const itemCfopRuim = construirItemDePara({
      trilha: 'ENTRADA_XML',
      codigoProduto: 'CFOP-1',
      descricaoProduto: 'Parafuso de Aco',
      ncmAtual: '73181500',
      ncmValidoSiscomex: true,
      cfopAtual: '5102',
      cstOuCsosnAtual: '00',
      crtEmitente: '3',
      regimeTributario: 'real',
      ufOrigem: 'SP',
      ufDestino: 'PR',
      anoCalendario: 2026,
      marcoLegal: marco,
      reforma,
      ds,
    });
    assert.equal(itemCfopRuim.severidade, 'BLOQUEANTE');
    assert.ok(avaliarGuardasCoerenciaItem(itemCfopRuim).some((v) => v.codigo === 'CFOP_INCOMPATIVEL_SENTIDO_UF'));

    // Subcaso D: xProd / NCM divergente (frango assado com NCM 02071200)
    const itemXprodDiv = construirItemDePara({
      trilha: 'SAIDA_ERP',
      codigoProduto: 'FRG-1',
      descricaoProduto: 'FRANGO ASSADO ROTISSERIE',
      ncmAtual: '02071200',
      ncmValidoSiscomex: true,
      cfopAtual: '5102',
      cstOuCsosnAtual: '00',
      regimeTributario: 'real',
      ufOrigem: 'PR',
      ufDestino: 'PR',
      anoCalendario: 2026,
      marcoLegal: marco,
      reforma,
      ds,
    });
    assert.notEqual(itemXprodDiv.severidade, 'CONFORME');
    assert.ok(avaliarGuardasCoerenciaItem(itemXprodDiv).some((v) => v.codigo === 'XPROD_NCM_DIVERGENTE'));

    // Subcaso E: Spoofing de CONFORME em relatorioDePara enviado à API -> HTTP 422 BLOQUEIO_COERENCIA_FISCAL
    const relSpoof = {
      ...relColisao,
      itens: relColisao.itens.map((it) => ({ ...it, severidade: 'CONFORME' })),
    };
    const resBloqExplicit422 = await postAuditoriaRelatorio(
      new Request('http://localhost:3000/api/auditoria-relatorio?format=carga-erp-csv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          relatorioDePara: relColisao,
          bloquearIncoerencia: true,
          permitirSimulacaoHardcoded: true,
        }),
      })
    );
    assert.equal(resBloqExplicit422.status, 422);
    const jsonBloqExplicit422 = await resBloqExplicit422.json();
    assert.equal(jsonBloqExplicit422.codigo, 'BLOQUEIO_COERENCIA_FISCAL');
    assert.ok(jsonBloqExplicit422.coerencia.violacoes.some((v) => v.codigo === 'COLISAO_NCM_CEST'));

    const res422 = await postAuditoriaRelatorio(
      new Request('http://localhost:3000/api/auditoria-relatorio?format=carga-erp-csv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          relatorioDePara: relSpoof,
          permitirSimulacaoHardcoded: true,
        }),
      })
    );
    assert.equal(res422.status, 422);
    const json422 = await res422.json();
    assert.equal(json422.codigo, 'BLOQUEIO_COERENCIA_FISCAL');
    assert.ok(json422.coerencia.violacoes.some((v) => v.codigo === 'MARCACAO_CONFORME_INVALIDA' || v.codigo === 'COLISAO_NCM_CEST'));

    // Mesma trava em /api/parametrizacao-relatorio com bloquearIncoerencia: true
    const resParam422 = await postParametrizacaoRelatorio(
      new Request('http://localhost:3000/api/parametrizacao-relatorio?format=carga-erp-csv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          payload: {
            contexto: { emitente: { regime: 'real', uf: 'PR' }, destinatario: { uf: 'PR' }, operacao: { anoReforma: 2026 } },
            itens: [{ cProd: 'COL-1', xProd: 'Caixa Plastica', ncm: '39269090', cest: '0301001', cfop: '5102', cstIcms: '00' }],
          },
          relatorioDePara: relSpoof,
          bloquearIncoerencia: true,
          permitirSimulacaoHardcoded: true,
        }),
      })
    );
    assert.equal(resParam422.status, 422);
    assert.equal((await resParam422.json()).codigo, 'BLOQUEIO_COERENCIA_FISCAL');
  } finally {
    if (prevDir !== undefined) process.env.RFB_DATA_DIR = prevDir;
    else delete process.env.RFB_DATA_DIR;
    if (prevProbe !== undefined) process.env.RTC_LIVE_PROBE = prevProbe;
    else delete process.env.RTC_LIVE_PROBE;
    resetRtcModeCacheForTests();
    resetRateLimitStore();
    await rm(dirVazio, { recursive: true, force: true });
  }
});

test('T3 — Reconciliação de créditos CPC 16 e bloqueio HTTP 422 por divergência de totais', async () => {
  const prevDir = process.env.RFB_DATA_DIR;
  const prevProbe = process.env.RTC_LIVE_PROBE;
  delete process.env.RTC_LIVE_PROBE;
  resetRateLimitStore();
  resetRtcModeCacheForTests();
  const dirVazio = await mkdtemp(join(tmpdir(), 'paridade-t3-'));
  process.env.RFB_DATA_DIR = dirVazio;

  try {
    const relReal2027 = consolidarCustosEntradaCPC16(
      [
        {
          index: 1,
          cProd: 'INS-1',
          xProd: 'Insumo Industrial',
          ncm: '39011010',
          cfop: '1101',
          uCom: 'KG',
          qCom: 100,
          vUnCom: 10,
          vProd: 1000,
          crtEmitente: '3',
          tributos: { cstIcms: '00', pICMS: 19.5, vICMS: 195, vIPI: 50, vIBS: 1, vCBS: 104 },
        },
      ],
      {
        regime: 'real',
        destinacao: 'industrializacao',
        tipoEstabelecimento: 'industria',
        anoBase: 2027,
        dataFatoGerador: '2027-04-01',
      }
    );
    const valReal = validarCoerenciaTotaisCpc16(relReal2027);
    assert.equal(valReal.coerente, true);
    assert.equal(valReal.divergencias.length, 0);

    const espCpc = projetarEspelhoCustoConsolidadoCpc16(relReal2027);
    assert.equal(espCpc.validacao.coerente, true);
    assert.equal(espCpc.totais.cmvTotal, relReal2027.custoTotalRealConsolidado);
    assert.equal(espCpc.totais.creditosRecuperaveisTotal, relReal2027.impostosRecuperaveisTotais);

    // Simples Nacional sem créditos + ST/FCP-ST
    const relSn = consolidarCustosEntradaCPC16(
      [
        {
          index: 1,
          cProd: 'SN-1',
          xProd: 'Mercadoria ST',
          ncm: '22021000',
          cfop: '1403',
          uCom: 'UN',
          qCom: 10,
          vUnCom: 10,
          vProd: 100,
          vFCPST: 2,
          crtEmitente: '3',
          tributos: { cstIcms: '10', vICMS: 19.5, vICMSST: 15, vFCPST: 2 },
        },
      ],
      { regime: 'simples', destinacao: 'comercializacao', anoBase: 2026 }
    );
    assert.equal(validarCoerenciaTotaisCpc16(relSn).coerente, true);
    assert.equal(relSn.impostosRecuperaveisTotais, 0);

    // Divergência proposital de R$ 10,00
    const valDiv = validarCoerenciaTotaisCpc16({
      ...relReal2027,
      custoTotalRealConsolidado: relReal2027.custoTotalRealConsolidado + 10,
    });
    assert.equal(valDiv.coerente, false);
    assert.ok(valDiv.divergencias.some((d) => d.campo === 'custoTotalRealConsolidado'));

    const valGenDiv = validarCoerenciaTotaisCpc16Generico({
      itens: [{ cmvTotal: 100, creditosRecuperaveisTotal: 20, tributosNaoRecuperaveisTotal: 5 }],
      totaisInformados: { cmvLiquidoTotal: 110, creditosRecuperaveisTotal: 20, tributosNaoRecuperaveisTotais: 5 },
    });
    assert.equal(valGenDiv.coerente, false);

    // API bloqueia com HTTP 422 quando totaisCpc16 diverge dos itensAuditados
    const res422 = await postAuditoriaRelatorio(
      new Request('http://localhost:3000/api/auditoria-relatorio?format=html', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          itensAuditados: [
            {
              cProd: 'INS-1',
              xProd: 'Insumo Industrial',
              ncm: '39011010',
              custoCpc16: {
                quantidade: 1,
                valorProdutoLiquido: 100,
                freteNfe: 0,
                seguroNfe: 0,
                outrasDespesasNfe: 0,
                freteCteFob: 0,
                tributosNaoRecuperaveis: { total: 5 },
                creditosRecuperaveis: { total: 20 },
                cmvLiquidoTotal: 85,
                cmvLiquidoUnitario: 85,
              },
            },
          ],
          totaisCpc16: { cmvLiquidoTotal: 999.99 },
          permitirSimulacaoHardcoded: true,
        }),
      })
    );
    assert.equal(res422.status, 422);
    const body422 = await res422.json();
    assert.equal(body422.codigo, 'BLOQUEIO_COERENCIA_FISCAL');
    assert.ok(body422.coerencia.violacoes.some((v) => v.codigo === 'DIVERGENCIA_TOTAIS_CPC16'));
  } finally {
    if (prevDir !== undefined) process.env.RFB_DATA_DIR = prevDir;
    else delete process.env.RFB_DATA_DIR;
    if (prevProbe !== undefined) process.env.RTC_LIVE_PROBE = prevProbe;
    else delete process.env.RTC_LIVE_PROBE;
    resetRtcModeCacheForTests();
    resetRateLimitStore();
    await rm(dirVazio, { recursive: true, force: true });
  }
});

test('T4 — Troca de vigência (2026 | 01-02/2027 | 03/2027+ | 2029-2033) & regApIBSCBSSN', () => {
  assert.equal(resolverVigenciaReforma('2026-06-15'), '2026');
  assert.equal(resolverVigenciaReforma('2027-01-15'), '01-02/2027');
  assert.equal(resolverVigenciaReforma('2027-02-28'), '01-02/2027');
  assert.equal(resolverVigenciaReforma('2027-03-01'), '03/2027+');
  assert.equal(resolverVigenciaReforma('2028-12-31'), '03/2027+');
  assert.equal(resolverVigenciaReforma('2029-01-01'), '2029-2033');
  assert.equal(resolverVigenciaReforma('2033-06-01'), '2029-2033');

  assert.equal(resolverRegApIbsCbsSn({ regimeTributario: 'simples' }), '0');
  assert.equal(resolverRegApIbsCbsSn({ regimeTributario: 'simples_hibrido' }), '1');
  assert.equal(resolverRegApIbsCbsSn({ regimeTributario: 'real' }), '');
  assert.equal(resolverRegApIbsCbsSn({ regimeTributario: 'simples', regApIBSCBSSN: '1' }), '1');

  const selo = formatarSeloContextoTemporal(
    normalizarContextoTemporalRegime({
      empresaId: 'emp-1',
      regimeTributario: 'simples_hibrido',
      dataFatoGerador: '2027-03-15',
      snapshotSha256: 'abc123',
    })
  );
  assert.ok(selo.includes('emp-1') && selo.includes('03/2027+') && selo.includes('regApIBSCBSSN=1'));

  // Impacto real da noventena MP 1.399/2026 (02/02/2027) em cerveja 22030000
  const itemJan27 = construirItemDePara({
    trilha: 'SAIDA_ERP',
    codigoProduto: 'CERV-1',
    descricaoProduto: 'Cerveja de Malte 350ml',
    ncmAtual: '22030000',
    ncmValidoSiscomex: true,
    cfopAtual: '5405',
    cstOuCsosnAtual: '60',
    regimeTributario: 'real',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    dataFatoGerador: '2027-01-15',
    anoCalendario: 2027,
    marcoLegal: marco,
    reforma,
    ds,
  });
  const itemMar27 = construirItemDePara({
    trilha: 'SAIDA_ERP',
    codigoProduto: 'CERV-1',
    descricaoProduto: 'Cerveja de Malte 350ml',
    ncmAtual: '22030000',
    ncmValidoSiscomex: true,
    cfopAtual: '5405',
    cstOuCsosnAtual: '60',
    regimeTributario: 'real',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    dataFatoGerador: '2027-03-15',
    anoCalendario: 2027,
    marcoLegal: marco,
    reforma,
    ds,
  });
  const item2029 = construirItemDePara({
    trilha: 'SAIDA_ERP',
    codigoProduto: 'CERV-1',
    descricaoProduto: 'Cerveja de Malte 350ml',
    ncmAtual: '22030000',
    ncmValidoSiscomex: true,
    cfopAtual: '5405',
    cstOuCsosnAtual: '60',
    regimeTributario: 'real',
    ufOrigem: 'PR',
    ufDestino: 'PR',
    dataFatoGerador: '2029-06-01',
    anoCalendario: 2029,
    marcoLegal: marco,
    reforma,
    ds,
  });

  assert.equal(itemJan27.aliquotasVigentes.reformaTributaria.vigenciaReforma, '01-02/2027');
  assert.equal(itemJan27.aliquotasVigentes.reformaTributaria.sujeitoIs, false);
  assert.equal(itemJan27.aliquotasVigentes.reformaTributaria.aliqIsPct, 0);

  assert.equal(itemMar27.aliquotasVigentes.reformaTributaria.vigenciaReforma, '03/2027+');
  assert.equal(itemMar27.aliquotasVigentes.reformaTributaria.sujeitoIs, true);
  assert.ok(itemMar27.aliquotasVigentes.reformaTributaria.aliqIsPct > 0);

  assert.equal(item2029.aliquotasVigentes.reformaTributaria.vigenciaReforma, '2029-2033');
  assert.ok(
    item2029.aliquotasVigentes.reformaTributaria.aliqIbsPct >
      itemMar27.aliquotasVigentes.reformaTributaria.aliqIbsPct
  );
});

test('T5 — Propagação de contexto temporal nos hooks, store e rotas (/api/motor-v4 e /api/auditoria-entrada)', async () => {
  const prevCenarioDir = process.env.CENARIOS_FISCAIS_STORE_DIR;
  const prevMotorDir = process.env.MOTOR_V4_STORE_DIR;
  const prevRfbDir = process.env.RFB_DATA_DIR;
  const prevProbe = process.env.RTC_LIVE_PROBE;
  delete process.env.RTC_LIVE_PROBE;
  resetRateLimitStore();
  resetRtcModeCacheForTests();

  const tmpDir = await mkdtemp(join(tmpdir(), 'paridade-t5-'));
  process.env.CENARIOS_FISCAIS_STORE_DIR = tmpDir;
  process.env.MOTOR_V4_STORE_DIR = tmpDir;
  process.env.RFB_DATA_DIR = tmpDir;

  try {
    // 1) Round-trip cenário fiscal persistido com campos temporais
    const salvo = await salvarCenarioFiscalEmpresa(
      {
        empresaId: 'emp-t5',
        regimeTributario: 'simples_hibrido',
        regApIBSCBSSN: '1',
        anoCalendario: 2027,
        dataFatoGerador: '2027-03-15',
        vigencia: '03/2027+',
        snapshotSha256: SNAPSHOT_SHA,
        ufOrigem: 'PR',
        ufDestino: 'PR',
        margemLiquidaPretendidaPct: 20,
        despesasComerciaisVariaveisPct: 5,
        rbt12: 360000,
        simularDocumentoInidoneo: false,
        aplicarConsultaSefaPr48_2026: true,
      },
      { baseDir: tmpDir }
    );
    const lido = await obterCenarioFiscalEmpresa('emp-t5', { baseDir: tmpDir });
    assert.deepEqual(lido, salvo);
    assert.equal(lido.regApIBSCBSSN, '1');
    assert.equal(lido.vigencia, '03/2027+');
    assert.equal(lido.snapshotSha256, SNAPSHOT_SHA);

    // 2) Helpers de contexto temporal em useParametrosPrecificacao sem afetar carregarAliquotasManuais
    const storage = criarStorageMock();
    salvarAliquotasManuais('emp-t5', { cbsPct: 10.4 }, storage);
    salvarContextoTemporalPrecificacao(
      'emp-t5',
      {
        empresaId: 'emp-t5',
        regimeTributario: 'simples_hibrido',
        regApIBSCBSSN: '1',
        dataFatoGerador: '2027-03-15',
        snapshotSha256: SNAPSHOT_SHA,
      },
      storage
    );
    assert.equal(carregarAliquotasManuais('emp-t5', storage).cbsPct, 10.4);
    const ctxPrec = carregarContextoTemporalPrecificacao('emp-t5', storage);
    assert.equal(ctxPrec.vigencia, '03/2027+');
    assert.equal(ctxPrec.regApIBSCBSSN, '1');
    assert.equal(ctxPrec.snapshotSha256, SNAPSHOT_SHA);
    limparAliquotasManuais('emp-t5', storage);
    assert.deepEqual(carregarAliquotasManuais('emp-t5', storage), {});

    // 3) POST /api/motor-v4 e GET ?recurso=decisoes
    const resPostV4 = await postMotorV4(
      new Request('http://localhost:3000/api/motor-v4', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          acao: 'salvar_decisao',
          empresaId: 'emp-t5',
          regimeTributario: 'simples_hibrido',
          regApIBSCBSSN: '1',
          dataFatoGerador: '2027-03-15',
          vigencia: '03/2027+',
          snapshotSha256: SNAPSHOT_SHA,
          produtoChave: 'P-001',
          contexto: { origem: 'teste' },
          contextoHash: 'ctxhash00001234',
          dataFato: '2027-03-15',
          status: 'AUTO',
          cst: '000',
          cClassTrib: '000001',
        }),
      })
    );
    assert.equal(resPostV4.status, 200);
    assert.equal(resPostV4.headers.get('X-Fiscal-Vigencia'), '03/2027+');
    assert.equal(resPostV4.headers.get('X-Fiscal-Regime'), 'simples_hibrido');
    assert.equal(resPostV4.headers.get('X-Snapshot-Sha256'), SNAPSHOT_SHA);
    const bodyPostV4 = await resPostV4.json();
    assert.equal(bodyPostV4.contextoTemporal.vigencia, '03/2027+');
    assert.equal(bodyPostV4.decisao.versoes.vigencia, '03/2027+');
    assert.equal(bodyPostV4.decisao.versoes.snapshotSha256, SNAPSHOT_SHA);

    const resGetV4 = await getMotorV4(
      new Request(
        `http://localhost:3000/api/motor-v4?recurso=decisoes&empresaId=emp-t5&regimeTributario=simples_hibrido&regApIBSCBSSN=1&dataFatoGerador=2027-03-15&snapshotSha256=${SNAPSHOT_SHA}`
      )
    );
    assert.equal(resGetV4.status, 200);
    assert.equal(resGetV4.headers.get('X-Fiscal-Vigencia'), '03/2027+');
    const bodyGetV4 = await resGetV4.json();
    assert.equal(bodyGetV4.contextoTemporal.regApIBSCBSSN, '1');

    // 4) POST /api/auditoria-entrada?action=extrair
    const fd = new FormData();
    fd.append('action', 'extrair');
    fd.append('empresaId', 'emp-t5');
    fd.append('regime', 'simples_hibrido');
    fd.append('regApIBSCBSSN', '1');
    fd.append('dataFatoGerador', '2027-03-15');
    fd.append('snapshotSha256', SNAPSHOT_SHA);
    fd.append('file', new File([criarXmlMinimoNfe()], 'nfe-teste.xml', { type: 'application/xml' }));

    const resAud = await postAuditoriaEntrada(
      new Request('http://localhost:3000/api/auditoria-entrada?action=extrair', {
        method: 'POST',
        body: fd,
      })
    );
    assert.equal(resAud.status, 200);
    assert.equal(resAud.headers.get('X-Fiscal-Vigencia'), '03/2027+');
    assert.equal(resAud.headers.get('X-Fiscal-Regime'), 'simples_hibrido');
    assert.equal(resAud.headers.get('X-Snapshot-Sha256'), SNAPSHOT_SHA);
    const bodyAud = await resAud.json();
    assert.equal(bodyAud.contextoTemporal.empresaId, 'emp-t5');
    assert.equal(bodyAud.contextoTemporal.regApIBSCBSSN, '1');
    assert.equal(bodyAud.contextoTemporal.vigencia, '03/2027+');
    assert.equal(bodyAud.contextoTemporal.snapshotSha256, SNAPSHOT_SHA);

    // Verifica estaticamente que useEmpresaAtiva e useCenarioFiscalPersistido expõem contextoTemporal
    const srcEmp = await fs.readFile(`${process.cwd()}/lib/hooks/useEmpresaAtiva.ts`, 'utf8');
    const srcCen = await fs.readFile(`${process.cwd()}/lib/hooks/useCenarioFiscalPersistido.ts`, 'utf8');
    assert.ok(srcEmp.includes('contextoTemporal') && srcEmp.includes('normalizarContextoTemporalRegime'));
    assert.ok(srcCen.includes('contextoTemporal') && srcCen.includes('vigencia'));
  } finally {
    if (prevCenarioDir !== undefined) process.env.CENARIOS_FISCAIS_STORE_DIR = prevCenarioDir;
    else delete process.env.CENARIOS_FISCAIS_STORE_DIR;
    if (prevMotorDir !== undefined) process.env.MOTOR_V4_STORE_DIR = prevMotorDir;
    else delete process.env.MOTOR_V4_STORE_DIR;
    if (prevRfbDir !== undefined) process.env.RFB_DATA_DIR = prevRfbDir;
    else delete process.env.RFB_DATA_DIR;
    if (prevProbe !== undefined) process.env.RTC_LIVE_PROBE = prevProbe;
    else delete process.env.RTC_LIVE_PROBE;
    resetRtcModeCacheForTests();
    resetRateLimitStore();
    await rm(tmpDir, { recursive: true, force: true });
  }
});
