/**
 * Suíte TDD — Etapa 3 (v8.9.3):
 *  - E3-V893-1: Extração XML real (804127, 567609 com tpEmis=7/xJust, 256626, 1359435 com tPag=90 + duplicata) e cfopEntradaMapeado coerente
 *  - E3-V893-2: Variação de CFOP_SEM_ST_COM_RETENCAO_ICMS10 por destinação (comercializacao, industrializacao, uso_consumo, ativo_imobilizado)
 *  - E3-V893-3: CSP + ausência de onclick/XSS nos laudos HTML de precificação, em /api/auditoria-relatorio (HTML/TXT) e em gerarTxtRelatorioDePara
 *  - E3-V893-4: Montagem JSDOM de DemonstrativoIncidenciasCard exibindo críticas (BLOQUEANTE/ALERTA/INFORMATIVA, 0 warnings act()) e fronteira DEP-1
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { JSDOM } from 'jsdom';

import { extrairDadosXmlNfe } from '../lib/extrator-nfe.ts';
import { auditarCriticasNfeEntrada } from '../lib/fiscal/auditoria-criticas-entrada.ts';
import { montarDemonstrativoIncidenciasEntrada } from '../lib/fiscal/demonstrativo-incidencias-entrada.ts';
import { gerarHtmlLaudoPrecificacao } from '../components/precificar/precificar-laudo-html.ts';
import { gerarTxtRelatorioDePara } from '../lib/relatorio-de-para-txt.ts';
import { POST as postAuditoriaRelatorio } from '../app/api/auditoria-relatorio/route.ts';
import { resetRateLimitStore } from '../lib/rate-limit.ts';

const ROOT = process.cwd();

function xmlNfe567609VirginiaSvc() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
  <NFe>
    <infNFe Id="NFe41261100333444000177550010005676091000567609" versao="4.00">
      <ide>
        <cUF>41</cUF><mod>55</mod><serie>1</serie><nNF>567609</nNF>
        <dhEmi>2026-11-11T09:00:00-03:00</dhEmi><tpNF>1</tpNF><finNFe>1</finNFe>
        <tpEmis>7</tpEmis>
        <xJust>Indisponibilidade SEFAZ/PR — contingencia SVC-RS</xJust>
      </ide>
      <emit>
        <CNPJ>00333444000177</CNPJ><xNome>VIRGINIA DISTRIBUIDORA LTDA</xNome>
        <enderEmit><UF>PR</UF></enderEmit><CRT>3</CRT>
      </emit>
      <dest>
        <CNPJ>08808773000100</CNPJ><xNome>BEBIDAS EDS LTDA</xNome>
        <enderDest><UF>PR</UF></enderDest>
      </dest>
      <det nItem="4">
        <prod>
          <cProd>VG-4</cProd><xProd>BEBIDA ST SEM CEST</xProd>
          <NCM>22021000</NCM><CFOP>5405</CFOP><uCom>UN</uCom>
          <qCom>10.0000</qCom><vUnCom>50.0000</vUnCom><vProd>500.00</vProd>
        </prod>
        <imposto>
          <ICMS><ICMS60><orig>0</orig><CST>60</CST><vBCSTRet>600.00</vBCSTRet><vICMSSTRet>117.00</vICMSSTRet></ICMS60></ICMS>
          <PIS><PISNT><CST>04</CST></PISNT></PIS>
          <COFINS><COFINSNT><CST>04</CST></COFINSNT></COFINS>
        </imposto>
      </det>
      <total><ICMSTot><vProd>500.00</vProd><vNF>500.00</vNF></ICMSTot></total>
    </infNFe>
  </NFe>
</nfeProc>`;
}

function xmlNfe1359435InabPagDup() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
  <NFe>
    <infNFe Id="NFe41261112345678000199550010013594351001359435" versao="4.00">
      <ide>
        <cUF>41</cUF><mod>55</mod><serie>1</serie><nNF>1359435</nNF>
        <dhEmi>2026-11-12T10:00:00-03:00</dhEmi><tpNF>1</tpNF><finNFe>1</finNFe>
      </ide>
      <emit>
        <CNPJ>12345678000199</CNPJ><xNome>INAB INDUSTRIA DE BEBIDAS LTDA</xNome>
        <enderEmit><UF>PR</UF></enderEmit><CRT>3</CRT>
      </emit>
      <dest>
        <CNPJ>08808773000100</CNPJ><xNome>BEBIDAS EDS LTDA</xNome>
        <enderDest><UF>PR</UF></enderDest>
      </dest>
      <det nItem="1">
        <prod>
          <cProd>INAB-1</cProd><xProd>CERVEJA PILSEN LATA 350ML</xProd>
          <NCM>22030000</NCM><CEST>0302100</CEST><CFOP>5105</CFOP><uCom>CX</uCom>
          <qCom>100.0000</qCom><vUnCom>68.9975</vUnCom><vProd>6899.75</vProd>
        </prod>
        <imposto>
          <ICMS>
            <ICMS10>
              <orig>0</orig><CST>10</CST>
              <vBC>6899.75</vBC><pICMS>19.50</pICMS><vICMS>1345.45</vICMS>
              <vBCST>9000.00</vBCST><pICMSST>19.50</pICMSST><vICMSST>458.57</vICMSST>
              <vBCFCPST>10092.00</vBCFCPST><pFCPST>2.00</pFCPST><vFCPST>201.84</vFCPST>
            </ICMS10>
          </ICMS>
          <IPI><cEnq>999</cEnq><IPITrib><CST>50</CST><vBC>6899.75</vBC><pIPI>2.9250</pIPI><vIPI>201.82</vIPI></IPITrib></IPI>
          <PIS><PISAliq><CST>02</CST><vBC>6899.75</vBC><pPIS>2.32</pPIS><vPIS>160.07</vPIS></PISAliq></PIS>
          <COFINS><COFINSAliq><CST>02</CST><vBC>6899.75</vBC><pCOFINS>10.68</pCOFINS><vCOFINS>736.89</vCOFINS></COFINSAliq></COFINS>
        </imposto>
      </det>
      <total>
        <ICMSTot>
          <vProd>6899.75</vProd><vICMS>1345.45</vICMS><vST>458.57</vST>
          <vFCPST>201.84</vFCPST><vIPI>201.82</vIPI><vNF>7761.98</vNF>
        </ICMSTot>
      </total>
      <cobr>
        <fat><nFat>1359435</nFat><vOrig>7761.98</vOrig><vLiq>7761.98</vLiq></fat>
        <dup><nDup>001</nDup><dVenc>2026-12-12</dVenc><vDup>7761.98</vDup></dup>
      </cobr>
      <pag>
        <detPag><tPag>90</tPag><vPag>0.00</vPag></detPag>
      </pag>
      <infAdic>
        <infAdFisco>REGIME ESPECIAL 7551/2023. Base ST conforme NPF N. 36/2026.</infAdFisco>
        <infCpl>REDESPACHO via Armazem Geral em Curitiba/PR.</infCpl>
      </infAdic>
    </infNFe>
  </NFe>
</nfeProc>`;
}

function xmlNfe256626HugoCini() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
  <NFe>
    <infNFe Id="NFe41261177888999000111550010002566261000256626" versao="4.00">
      <ide>
        <cUF>41</cUF><mod>55</mod><serie>1</serie><nNF>256626</nNF>
        <dhEmi>2026-11-15T10:00:00-03:00</dhEmi><tpNF>1</tpNF><finNFe>1</finNFe>
      </ide>
      <emit>
        <CNPJ>77888999000111</CNPJ><xNome>HUGO CINI BEBIDAS LTDA</xNome>
        <enderEmit><UF>PR</UF></enderEmit><CRT>3</CRT>
      </emit>
      <dest>
        <CNPJ>08808773000100</CNPJ><xNome>MG DAL SANTO NEVES</xNome>
        <enderDest><UF>PR</UF></enderDest>
      </dest>
      <det nItem="1">
        <prod>
          <cProd>CINI-1</cProd><xProd>GASOSA FRAMBOESA CINI 600 ML</xProd>
          <NCM>22021000</NCM><CFOP>5403</CFOP><uCom>FD</uCom>
          <qCom>5.0000</qCom><vUnCom>36.2500</vUnCom><vProd>181.25</vProd>
        </prod>
        <imposto>
          <ICMS><ICMS10><orig>0</orig><CST>10</CST><vBC>181.25</vBC><pICMS>19.50</pICMS><vICMS>35.34</vICMS><vBCST>250.00</vBCST><pICMSST>19.50</pICMSST><vICMSST>15.00</vICMSST></ICMS10></ICMS>
          <PIS><PISNT><CST>04</CST></PISNT></PIS>
          <COFINS><COFINSNT><CST>04</CST></COFINSNT></COFINS>
        </imposto>
      </det>
      <det nItem="2">
        <prod>
          <cProd>CINI-2</cProd><xProd>GASOSA GUAR/ABACAXI CINI 600 ML</xProd>
          <NCM>22021000</NCM><CEST>0301001</CEST><CFOP>5403</CFOP><uCom>FD</uCom>
          <qCom>5.0000</qCom><vUnCom>36.2500</vUnCom><vProd>181.25</vProd>
        </prod>
        <imposto>
          <ICMS><ICMS10><orig>0</orig><CST>10</CST><vBC>181.25</vBC><pICMS>19.50</pICMS><vICMS>35.34</vICMS><vBCST>250.00</vBCST><pICMSST>19.50</pICMSST><vICMSST>15.00</vICMSST></ICMS10></ICMS>
          <PIS><PISNT><CST>04</CST></PISNT></PIS>
          <COFINS><COFINSNT><CST>04</CST></COFINSNT></COFINS>
        </imposto>
      </det>
      <det nItem="3">
        <prod>
          <cProd>CINI-3</cProd><xProd>GASOSA LARANJA CINI 600 ML</xProd>
          <NCM>22021000</NCM><CFOP>5403</CFOP><uCom>FD</uCom>
          <qCom>5.0000</qCom><vUnCom>36.2480</vUnCom><vProd>181.24</vProd>
        </prod>
        <imposto>
          <ICMS><ICMS10><orig>0</orig><CST>10</CST><vBC>181.24</vBC><pICMS>19.50</pICMS><vICMS>35.34</vICMS><vBCST>250.00</vBCST><pICMSST>19.50</pICMSST><vICMSST>15.00</vICMSST></ICMS10></ICMS>
          <PIS><PISNT><CST>04</CST></PISNT></PIS>
          <COFINS><COFINSNT><CST>04</CST></COFINSNT></COFINS>
        </imposto>
      </det>
      <total><ICMSTot><vProd>543.74</vProd><vST>45.00</vST><vNF>643.74</vNF></ICMSTot></total>
      <infAdic><infCpl>Exclusao ICMS da base PIS/COFINS conforme acao n. 50072495020194047000.</infCpl></infAdic>
    </infNFe>
  </NFe>
</nfeProc>`;
}

function xmlNfe804127Acipar() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
  <NFe>
    <infNFe Id="NFe41261100111222000188550010008041271000804127" versao="4.00">
      <ide>
        <cUF>41</cUF><mod>55</mod><serie>1</serie><nNF>804127</nNF>
        <dhEmi>2026-11-10T09:00:00-03:00</dhEmi><tpNF>1</tpNF><finNFe>1</finNFe>
      </ide>
      <emit>
        <CNPJ>00111222000188</CNPJ><xNome>ACIPAR DISTRIBUIDORA LTDA</xNome>
        <enderEmit><UF>PR</UF></enderEmit><CRT>3</CRT>
      </emit>
      <dest>
        <CNPJ>08808773000100</CNPJ><xNome>BEBIDAS EDS LTDA</xNome>
        <enderDest><UF>PR</UF></enderDest>
      </dest>
      <det nItem="1">
        <prod>
          <cProd>LUB-1</cProd><xProd>OLEO LUBRIFICANTE 5W30</xProd>
          <NCM>27101932</NCM><CEST>0600700</CEST><CFOP>5655</CFOP><uCom>LT</uCom>
          <qCom>100.0000</qCom><vUnCom>47.9353</vUnCom><vProd>4793.53</vProd>
        </prod>
        <imposto>
          <ICMS><ICMS60><orig>0</orig><CST>60</CST><vBCSTRet>5108.55</vBCSTRet><pST>19.50</pST><vICMSSubstituto>349.79</vICMSSubstituto><vICMSSTRet>620.82</vICMSSTRet></ICMS60></ICMS>
          <PIS><PISAliq><CST>01</CST><vBC>4793.53</vBC><pPIS>1.65</pPIS><vPIS>79.09</vPIS></PISAliq></PIS>
          <COFINS><COFINSAliq><CST>01</CST><vBC>4793.53</vBC><pCOFINS>7.60</pCOFINS><vCOFINS>364.32</vCOFINS></COFINSAliq></COFINS>
        </imposto>
      </det>
      <total><ICMSTot><vProd>4793.53</vProd><vNF>4793.53</vNF></ICMSTot></total>
    </infNFe>
  </NFe>
</nfeProc>`;
}

// ============================================================================
// E3-V893-1: Extração XML Real (4 notas) + cfopEntradaMapeado + Críticas
// ============================================================================
test('E3-V893-1: Extração real de 804127, 567609 (tpEmis=7/xJust), 256626 e 1359435 (tPag=90/dup) + cfopEntradaMapeado', () => {
  const ext567 = extrairDadosXmlNfe(xmlNfe567609VirginiaSvc());
  assert.equal(ext567.identificacao.tpEmis, '7');
  assert.ok(ext567.identificacao.xJust?.includes('SVC-RS'));
  const crit567 = auditarCriticasNfeEntrada({ extracao: ext567 });
  assert.ok(crit567.some((c) => c.codigo === 'CONTINGENCIA_SVC_ATIVA' && c.descricao.includes('SVC-RS')));
  assert.ok(crit567.some((c) => c.codigo === 'CEST_AUSENTE_EM_OPERACAO_ST' && c.nItem === 4));

  const ext1359 = extrairDadosXmlNfe(xmlNfe1359435InabPagDup());
  assert.equal(ext1359.pagamento?.tPag, '90');
  assert.equal(ext1359.pagamento?.vPag, 0);
  assert.equal(ext1359.cobranca?.vFat, 7761.98);
  assert.equal(ext1359.cobranca?.vLiq, 7761.98);
  assert.equal(ext1359.cobranca?.duplicatas?.[0]?.vDup, 7761.98);
  assert.equal(ext1359.itens[0].cfopEntradaMapeado, '1403');
  const crit1359 = auditarCriticasNfeEntrada({ extracao: ext1359 });
  assert.ok(crit1359.some((c) => c.codigo === 'TPAG_90_COM_DUPLICATA_COBRANCA' && c.descricao.includes('7.761,98')));
  assert.ok(crit1359.some((c) => c.codigo === 'CFOP_SEM_ST_COM_RETENCAO_ICMS10' && c.nItem === 1));
  assert.ok(crit1359.some((c) => c.codigo === 'BENEFICIO_OU_REGIME_ESPECIAL_INFADIC'));

  const ext256 = extrairDadosXmlNfe(xmlNfe256626HugoCini());
  assert.equal(ext256.itens[0].cfopEntradaMapeado, '1403');
  assert.equal(ext256.itens[1].cfopEntradaMapeado, '1403');
  const crit256 = auditarCriticasNfeEntrada({
    extracao: ext256,
    empresaAtiva: { cnpj: '08808773000100', razaoSocial: 'BEBIDAS EDS LTDA' },
  });
  assert.deepEqual(
    crit256.filter((c) => c.codigo === 'CEST_AUSENTE_EM_OPERACAO_ST').map((c) => c.nItem),
    [1, 3]
  );
  assert.ok(crit256.some((c) => c.codigo === 'RAZAO_SOCIAL_DIVERGENTE_MESMO_CNPJ'));

  const ext804 = extrairDadosXmlNfe(xmlNfe804127Acipar());
  const crit804 = auditarCriticasNfeEntrada({ extracao: ext804 });
  assert.ok(crit804.some((c) => c.codigo === 'PIS_COFINS_CST01_LUBRIFICANTE_2710' && c.descricao.includes('443,41')));
});

// ============================================================================
// E3-V893-2: Variação de CFOP_SEM_ST_COM_RETENCAO_ICMS10 por Destinação
// ============================================================================
test('E3-V893-2: CFOP_SEM_ST_COM_RETENCAO_ICMS10 varia orientação por destinação (interna e interestadual)', () => {
  const base = (cfop) => ({
    identificacao: { numero: '900', finNFe: '1' },
    destinatario: { cnpj: '08808773000100', uf: 'PR' },
    itens: [
      {
        index: 1,
        cProd: 'X1',
        xProd: 'INSUMO COM ICMS10',
        ncm: '22030000',
        cest: '0302100',
        cfop,
        vProd: 1000,
        tributos: { cstIcms: '10', vICMSST: 120, vFCPST: 20 },
      },
    ],
  });

  const cCom = auditarCriticasNfeEntrada({ extracao: base('5105'), destinacaoPadrao: 'comercializacao' })
    .find((c) => c.codigo === 'CFOP_SEM_ST_COM_RETENCAO_ICMS10');
  assert.ok(cCom?.descricao.includes('1403') && cCom.acaoRecomendada.includes('1403'));

  const cComInter = auditarCriticasNfeEntrada({ extracao: base('6102'), destinacaoPadrao: 'comercializacao' })
    .find((c) => c.codigo === 'CFOP_SEM_ST_COM_RETENCAO_ICMS10');
  assert.ok(cComInter?.descricao.includes('2403') && cComInter.acaoRecomendada.includes('2403'));

  const cInd = auditarCriticasNfeEntrada({ extracao: base('5105'), destinacaoPadrao: 'industrializacao' })
    .find((c) => c.codigo === 'CFOP_SEM_ST_COM_RETENCAO_ICMS10');
  assert.ok(cInd?.descricao.includes('1101') && cInd.descricao.includes('Art. 25, § 11'));

  const cIndInter = auditarCriticasNfeEntrada({ extracao: base('6102'), destinacaoPorItem: { 1: 'industrializacao' } })
    .find((c) => c.codigo === 'CFOP_SEM_ST_COM_RETENCAO_ICMS10');
  assert.ok(cIndInter?.descricao.includes('2101') && cIndInter.acaoRecomendada.includes('Art. 25, § 11'));

  const cUso = auditarCriticasNfeEntrada({ extracao: base('5105'), destinacaoPadrao: 'uso_consumo' })
    .find((c) => c.codigo === 'CFOP_SEM_ST_COM_RETENCAO_ICMS10');
  assert.ok(cUso?.descricao.includes('1556'));

  const cUsoInter = auditarCriticasNfeEntrada({ extracao: base('6102'), destinacaoPadrao: 'uso_consumo' })
    .find((c) => c.codigo === 'CFOP_SEM_ST_COM_RETENCAO_ICMS10');
  assert.ok(cUsoInter?.descricao.includes('2556'));

  const cAtivo = auditarCriticasNfeEntrada({ extracao: base('5105'), destinacaoPadrao: 'ativo_imobilizado' })
    .find((c) => c.codigo === 'CFOP_SEM_ST_COM_RETENCAO_ICMS10');
  assert.ok(cAtivo?.descricao.includes('1551') && cAtivo.descricao.includes('CIAP'));

  const cAtivoInter = auditarCriticasNfeEntrada({ extracao: base('6102'), destinacaoPadrao: 'ativo_imobilizado' })
    .find((c) => c.codigo === 'CFOP_SEM_ST_COM_RETENCAO_ICMS10');
  assert.ok(cAtivoInter?.descricao.includes('2551') && cAtivoInter.descricao.includes('CIAP'));

  // Repasse no demonstrativo 4 pilares
  const demoInd = montarDemonstrativoIncidenciasEntrada({
    extracao: extrairDadosXmlNfe(xmlNfe1359435InabPagDup()),
    empresaDestinataria: { cnpj: '08808773000100', uf: 'PR', regimeTributario: 'lucro_real', crt: '3' },
    destinacaoPadrao: 'industrializacao',
  });
  const critDemo = demoInd.criticasEntrada.find((c) => c.codigo === 'CFOP_SEM_ST_COM_RETENCAO_ICMS10');
  assert.ok(critDemo?.descricao.includes('1101') && critDemo.descricao.includes('Art. 25, § 11'));
});

// ============================================================================
// E3-V893-3: CSP nos Laudos de Precificação + Críticas em HTML/TXT sem XSS/CRLF
// ============================================================================
test('E3-V893-3: CSP e anti-XSS nos laudos de precificação, /api/auditoria-relatorio (HTML/TXT) e gerarTxtRelatorioDePara', async () => {
  resetRateLimitStore();

  const xss = '<script>alert(1)</script>';
  const laudoHtml = gerarHtmlLaudoPrecificacao({
    modo: 'resumido',
    itemAtual: { codigo: `COD-${xss}`, descricao: `PROD ${xss}`, ncm: '22030000', cfop: '5102', quantidade: 1 },
    cfopExibicao: '5102 -> 1403 -> 5405',
    destinacao: 'comercializacao',
    crtEmitente: '3',
    regime: 'simples',
    empresaAtiva: { razaoSocial: `EMP ${xss}`, cnpj: '08808773000100', uf: 'PR' },
    ufOrigem: 'PR',
    ufDestino: 'PR',
    ano: 2026,
    compCusto: {
      valorProdutoBruto: 100,
      descontosIncondicionais: 0,
      freteSeguroOutros: 0,
      tributosNaoRecuperaveis: { total: 10 },
      impostosARecuperar: { totalImpostosRecuperaveis: 0 },
      custoAquisicaoReal: 110,
      custoUnitarioReal: 110,
    },
    resultado: {
      entrada: { custoLiquido: 110 },
      preco: { vProdLiq: 150, vICMS: 0, vCBS: 0, vIBS: 0, vIS: 0, precoFinal: 150 },
      resultado: { despesasVariaveis: 10, irpjCsll: 0, lucroLiquido: 30, margemRealizadaPct: 20, indiceMcPct: 26.7 },
      baseLegal: [],
      alertas: [],
    },
    comparativo: {
      melhorMargemLiquida: { regime: 'simples' },
      melhorCompetitividadeB2B: { regime: 'real' },
      regimes: {
        simples: { custoAquisicaoReal: 110, precoVendaFinalNota: 150, creditoTransferidoClienteB2B: 0, margemLiquidaValor: 30, margemLiquidaPct: 20 },
        simples_hibrido: { custoAquisicaoReal: 110, precoVendaFinalNota: 150, creditoTransferidoClienteB2B: 10, margemLiquidaValor: 25, margemLiquidaPct: 16.7 },
        presumido: { custoAquisicaoReal: 110, precoVendaFinalNota: 155, creditoTransferidoClienteB2B: 18, margemLiquidaValor: 22, margemLiquidaPct: 14.2 },
        real: { custoAquisicaoReal: 100, precoVendaFinalNota: 155, creditoTransferidoClienteB2B: 25, margemLiquidaValor: 28, margemLiquidaPct: 18.1 },
      },
    },
    custosFixosTotais: 5000,
    tipoEstabelecimento: 'comercio',
    beneficiosFiscais: { reforma: {}, icms: {} },
    analiseSimplesHibrido: {
      valorDasSemExpurgo: 100,
      aliquotaDasOriginalPct: 4,
      fatorExpurgoDasPct: 10,
      valorDasComExpurgo: 90,
      aliquotaDasAjustadaPct: 3.6,
      economiaDas: 10,
      debitoIbsCbsVenda: 0,
      creditoEntradaAproveitado: 0,
      saldoIbsCbsAPagar: 0,
      cargaTributariaTotal: 90,
      creditoB2bTradicionalPct: 0,
      creditoB2bHibridoPct: 0,
      ganhoCompetitividadeB2bPct: 0,
      ganhoCompetitividadeB2bValor: 0,
      pontoInflexao: { creditoMinimoEntradaParaEmpatePct: 0, regimeVencedor: 'simples', justificativa: 'ok' },
    },
  });

  assert.ok(
    laudoHtml.includes(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:;">`),
    'Laudo HTML de precificação deve incluir meta CSP'
  );
  assert.equal(/onclick=/i.test(laudoHtml), false, 'Laudo HTML de precificação não deve conter onclick inline');
  assert.equal(laudoHtml.includes('<script>alert(1)</script>'), false, 'Payload XSS não pode aparecer sem escape');
  assert.ok(laudoHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));

  const demo = montarDemonstrativoIncidenciasEntrada({
    extracao: extrairDadosXmlNfe(xmlNfe1359435InabPagDup()),
    empresaDestinataria: { cnpj: '08808773000100', uf: 'PR', regimeTributario: 'simples_nacional', crt: '1' },
  });
  demo.criticasEntrada.push({
    codigo: 'CONTINGENCIA_SVC_ATIVA',
    severidade: 'BLOQUEANTE',
    escopo: 'DOCUMENTO',
    titulo: `Critica ${xss}\r\nLINHA_INJETADA`,
    descricao: `Desc ${xss}\r\nDESC_INJETADA`,
    impactoCreditosOuDecisao: 'Impacto teste',
    acaoRecomendada: 'Acao teste',
    baseLegal: 'Base teste',
  });

  const payload = {
    format: 'html',
    regime: 'simples_nacional',
    empresaAtiva: { cnpj: '08808773000100', razaoSocial: 'BEBIDAS EDS LTDA', uf: 'PR', regime: 'simples_nacional' },
    demonstrativoIncidencias: demo,
    permitirSimulacaoHardcoded: true,
  };

  const rHtml = await postAuditoriaRelatorio(
    new Request('http://localhost/api/auditoria-relatorio?format=html', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '127.0.93.1' },
      body: JSON.stringify(payload),
    })
  );
  assert.equal(rHtml.status, 200);
  assert.match(rHtml.headers.get('cache-control') || '', /no-store/i);
  const html = await rHtml.text();
  assert.ok(html.includes('Content-Security-Policy'));
  assert.ok(html.includes('Críticas da NF-e de Entrada'));
  assert.ok(html.includes('<th scope="col">Severidade</th>'));
  assert.equal(html.includes('<script>alert(1)</script>'), false);
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));

  const rTxt = await postAuditoriaRelatorio(
    new Request('http://localhost/api/auditoria-relatorio?format=txt', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '127.0.93.2' },
      body: JSON.stringify({ ...payload, format: 'txt' }),
    })
  );
  assert.equal(rTxt.status, 200);
  const txt = await rTxt.text();
  assert.ok(txt.includes('[CRÍTICAS DA NF-E DE ENTRADA & RISCOS DE CRÉDITO]'));
  assert.equal(txt.includes('\r\nLINHA_INJETADA'), false);
  assert.equal(txt.includes('\r\nDESC_INJETADA'), false);

  const dpTxt = gerarTxtRelatorioDePara(
    {
      trilha: 'ENTRADA_XML',
      operacao: {
        regimeTributario: 'simples_nacional',
        ufOrigem: 'PR',
        ufDestino: 'PR',
        anoCalendario: 2026,
        dataFatoGerador: '2026-11-12',
      },
      resumoKpis: { totalItens: 0, conformes: 0, bloqueantes: 0, alertas: 0, pendenciasCobertura: 0 },
      itens: [],
    },
    { criticasEntrada: demo.criticasEntrada }
  );
  assert.ok(dpTxt.includes('[CRÍTICAS DA NF-E DE ENTRADA & IMPACTO EM CRÉDITOS]'));
  assert.equal(dpTxt.includes('\r\nLINHA_INJETADA'), false);
});

// ============================================================================
// E3-V893-4: JSDOM DemonstrativoIncidenciasCard + 0 warnings act() + DEP-1
// ============================================================================
test('E3-V893-4: JSDOM DemonstrativoIncidenciasCard exibe críticas acessíveis (0 act warnings) e preserva DEP-1', async () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="e3-v893-root"></div></body></html>', {
    url: 'http://localhost/',
    pretendToBeVisual: true,
  });
  const w = dom.window;
  const g = globalThis;
  const prev = {
    window: g.window,
    document: g.document,
    navigator: g.navigator,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    consoleError: console.error,
  };
  const actWarnings = [];
  g.window = w;
  g.document = w.document;
  Object.defineProperty(g, 'navigator', { value: w.navigator, writable: true, configurable: true });
  for (const k of ['HTMLElement', 'HTMLInputElement', 'HTMLButtonElement', 'Event', 'MouseEvent', 'FocusEvent', 'KeyboardEvent', 'Node', 'Text']) {
    if (w[k]) g[k] = w[k];
  }
  g.IS_REACT_ACT_ENVIRONMENT = true;
  console.error = (...args) => {
    const msg = args.map(String).join(' ');
    if (/\bact\(/i.test(msg) || /not wrapped in act/i.test(msg)) actWarnings.push(msg);
    prev.consoleError(...args);
  };

  try {
    const React = (await import('react')).default;
    const { act } = await import('react');
    const { createRoot } = await import('react-dom/client');
    const DemonstrativoIncidenciasCard = (await import('../components/auditoria/DemonstrativoIncidenciasCard.tsx')).default;

    const demo = montarDemonstrativoIncidenciasEntrada({
      extracao: extrairDadosXmlNfe(xmlNfe1359435InabPagDup()),
      empresaDestinataria: { cnpj: '08808773000100', uf: 'PR', regimeTributario: 'simples_nacional', crt: '1' },
    });
    demo.criticasEntrada.push({
      codigo: 'CONTINGENCIA_SVC_ATIVA',
      severidade: 'BLOQUEANTE',
      escopo: 'DOCUMENTO',
      titulo: 'Crítica bloqueante de teste',
      descricao: 'Falha estrutural crítica.',
      impactoCreditosOuDecisao: 'Impede escrituração até regularização.',
      acaoRecomendada: 'Regularizar documento.',
      baseLegal: 'Ajuste SINIEF nº 07/2005.',
    });

    const container = w.document.getElementById('e3-v893-root');
    const root = createRoot(container);

    await act(async () => {
      root.render(React.createElement(DemonstrativoIncidenciasCard, { demonstrativo: demo }));
    });

    const bloco = container.querySelector('[data-testid="bloco-criticas-entrada"]');
    assert.ok(bloco, 'Deve renderizar bloco-criticas-entrada');
    const bloq = container.querySelector('[data-testid="criticas-entrada-bloqueantes"]');
    assert.ok(bloq && bloq.getAttribute('role') === 'alert', 'BLOQUEANTE deve usar role="alert"');
    const avisos = container.querySelector('[data-testid="criticas-entrada-avisos"]');
    assert.ok(
      avisos && avisos.getAttribute('role') === 'status' && avisos.getAttribute('aria-live') === 'polite',
      'ALERTA/INFORMATIVA devem usar role="status" e aria-live="polite"'
    );
    assert.ok(bloco.querySelectorAll('th[scope="col"]').length >= 5, 'Tabelas de críticas devem ter <th scope="col">');
    assert.ok(bloco.innerHTML.includes('tabular-nums'));

    await act(async () => {
      root.unmount();
    });
    assert.equal(actWarnings.length, 0, `Sem avisos act(...): ${actWarnings.join(' | ')}`);
  } finally {
    console.error = prev.consoleError;
    g.window = prev.window;
    g.document = prev.document;
    g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
  }

  // Fronteira DEP-1 (zero imports node:*)
  const arquivosDep1 = [
    'lib/extrator-nfe-types.ts',
    'lib/fiscal/auditoria-criticas-entrada.ts',
    'lib/fiscal/demonstrativo-incidencias-entrada.ts',
    'lib/relatorio-de-para-txt.ts',
    'components/auditoria/DemonstrativoIncidenciasCard.tsx',
    'components/AuditoriaEntrada.tsx',
    'components/precificar/precificar-laudo-html.ts',
  ];
  for (const rel of arquivosDep1) {
    const src = await fs.readFile(path.join(ROOT, rel), 'utf8');
    assert.equal(/from\s+['"]node:|require\(['"]node:/.test(src), false, `Violação DEP-1 em ${rel}`);
  }
});
