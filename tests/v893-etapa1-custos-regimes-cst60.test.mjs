/**
 * Suíte TDD — Etapa 1 (v8.9.3):
 *  - E1-V893-1: NF-e 1359435 (INAB) — vFCPST no CMV (R$ 7.761,98) + Neutralidade IBS/CBS 2026 (NEUTRO_2026) + NF-e 256626 (R$ 643,74)
 *  - E1-V893-2: Comparativo independente dos 4 regimes (CST 00/01 normal vs. CST 10/02 bebidas monofásicas + CST 02 genérico)
 *  - E1-V893-3: Bloco informativo CST 60 / ICMS60 no CPC 16 (NF-es 804127 Acipar e 567609 Virginia) + XSS + ausência + rota API
 *  - E1-V893-4: Fronteira DEP-1 (zero imports node:* em lib/custos.ts e lib/extrator-nfe-types.ts)
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { join } from 'node:path';

import { extrairDadosXmlNfe } from '../lib/extrator-nfe.ts';
import {
  consolidarCustosEntradaCPC16,
  gerarRelatorioCustosHtml,
  gerarRelatorioCustosDocumentoHtml,
} from '../lib/custos.ts';
import { orquestrarAnaliseNfeCompleta } from '../lib/engine/orquestrador-fiscal.ts';
import { POST as postAuditoriaRelatorio } from '../app/api/auditoria-relatorio/route.ts';

function mockFetchOffline() {
  const prev = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ valido: true }), { status: 503 });
  return () => {
    globalThis.fetch = prev;
  };
}

function xmlNfe1359435Inab() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
  <NFe>
    <infNFe Id="NFe41261112345678000199550010013594351001359435" versao="4.00">
      <ide>
        <cUF>41</cUF><mod>55</mod><serie>1</serie><nNF>1359435</nNF>
        <dhEmi>2026-11-12T10:00:00-03:00</dhEmi><tpNF>1</tpNF>
      </ide>
      <emit>
        <CNPJ>12345678000199</CNPJ><xNome>INAB INDUSTRIA DE BEBIDAS LTDA</xNome>
        <enderEmit><UF>PR</UF></enderEmit><CRT>3</CRT>
      </emit>
      <dest>
        <CNPJ>80815574000157</CNPJ><xNome>EMPRESA ADQUIRENTE PR LTDA</xNome>
        <enderDest><UF>PR</UF></enderDest>
      </dest>
      <det nItem="1">
        <prod>
          <cProd>BEB-1359</cProd>
          <xProd>CERVEJA PILSEN LATA 350ML</xProd>
          <NCM>22030000</NCM>
          <CEST>0302100</CEST>
          <CFOP>5401</CFOP>
          <uCom>CX</uCom>
          <qCom>100.0000</qCom>
          <vUnCom>68.9975</vUnCom>
          <vProd>6899.75</vProd>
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
          <IPI>
            <cEnq>999</cEnq>
            <IPITrib><CST>50</CST><vBC>6899.75</vBC><pIPI>2.9250</pIPI><vIPI>201.82</vIPI></IPITrib>
          </IPI>
          <PIS><PISAliq><CST>02</CST><vBC>6899.75</vBC><pPIS>2.32</pPIS><vPIS>160.07</vPIS></PISAliq></PIS>
          <COFINS><COFINSAliq><CST>02</CST><vBC>6899.75</vBC><pCOFINS>10.68</pCOFINS><vCOFINS>736.89</vCOFINS></COFINSAliq></COFINS>
          <IBSCBS>
            <CST>000</CST><cClassTrib>000001</cClassTrib>
            <gIBSCBS>
              <vBC>4461.00</vBC>
              <gIBSUF><pIBSUF>0.05</pIBSUF><vIBSUF>2.23</vIBSUF></gIBSUF>
              <gIBSMun><pIBSMun>0.05</pIBSMun><vIBSMun>2.23</vIBSMun></gIBSMun>
              <vIBS>4.46</vIBS>
              <gCBS><pCBS>0.90</pCBS><vCBS>40.15</vCBS></gCBS>
            </gIBSCBS>
          </IBSCBS>
        </imposto>
      </det>
      <total>
        <ICMSTot>
          <vProd>6899.75</vProd><vICMS>1345.45</vICMS><vST>458.57</vST>
          <vFCPST>201.84</vFCPST><vIPI>201.82</vIPI><vNF>7761.98</vNF>
        </ICMSTot>
      </total>
    </infNFe>
  </NFe>
</nfeProc>`;
}

function xmlNfe256626() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
  <NFe>
    <infNFe Id="NFe41261112345678000199550010002566261000256626" versao="4.00">
      <ide>
        <cUF>41</cUF><mod>55</mod><serie>1</serie><nNF>256626</nNF>
        <dhEmi>2026-11-15T10:00:00-03:00</dhEmi><tpNF>1</tpNF>
      </ide>
      <emit>
        <CNPJ>12345678000199</CNPJ><xNome>DISTRIBUIDORA PR LTDA</xNome>
        <enderEmit><UF>PR</UF></enderEmit><CRT>3</CRT>
      </emit>
      <dest>
        <CNPJ>80815574000157</CNPJ><xNome>EMPRESA ADQUIRENTE PR LTDA</xNome>
        <enderDest><UF>PR</UF></enderDest>
      </dest>
      <det nItem="1">
        <prod>
          <cProd>PROD-256626</cProd>
          <xProd>REFRIGERANTE PET 2L</xProd>
          <NCM>22021000</NCM>
          <CFOP>5401</CFOP>
          <uCom>FD</uCom>
          <qCom>10.0000</qCom>
          <vUnCom>54.3740</vUnCom>
          <vProd>543.74</vProd>
        </prod>
        <imposto>
          <ICMS>
            <ICMS10>
              <orig>0</orig><CST>10</CST>
              <vBC>543.74</vBC><pICMS>19.50</pICMS><vICMS>106.03</vICMS>
              <vBCST>774.51</vBCST><pICMSST>19.50</pICMSST><vICMSST>45.00</vICMSST>
              <vBCFCPST>1250.00</vBCFCPST><pFCPST>2.00</pFCPST><vFCPST>25.00</vFCPST>
            </ICMS10>
          </ICMS>
          <IPI><cEnq>999</cEnq><IPITrib><CST>50</CST><vBC>543.74</vBC><pIPI>5.5173</pIPI><vIPI>30.00</vIPI></IPITrib></IPI>
          <PIS><PISNT><CST>04</CST></PISNT></PIS>
          <COFINS><COFINSNT><CST>04</CST></COFINSNT></COFINS>
        </imposto>
      </det>
      <total>
        <ICMSTot>
          <vProd>543.74</vProd><vST>45.00</vST><vFCPST>25.00</vFCPST><vIPI>30.00</vIPI><vNF>643.74</vNF>
        </ICMSTot>
      </total>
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
        <dhEmi>2026-11-10T09:00:00-03:00</dhEmi><tpNF>1</tpNF>
      </ide>
      <emit>
        <CNPJ>00111222000188</CNPJ><xNome>ACIPAR DISTRIBUIDORA LTDA</xNome>
        <enderEmit><UF>PR</UF></enderEmit><CRT>3</CRT>
      </emit>
      <dest>
        <CNPJ>80815574000157</CNPJ><xNome>EMPRESA ADQUIRENTE PR LTDA</xNome>
        <enderDest><UF>PR</UF></enderDest>
      </dest>
      <det nItem="1">
        <prod>
          <cProd>AC-01</cProd>
          <xProd>PRODUTO ST ANTERIOR ACIPAR</xProd>
          <NCM>87082999</NCM>
          <CEST>0107600</CEST>
          <CFOP>5405</CFOP>
          <uCom>UN</uCom>
          <qCom>10.0000</qCom>
          <vUnCom>479.3530</vUnCom>
          <vProd>4793.53</vProd>
        </prod>
        <imposto>
          <ICMS>
            <ICMS60>
              <orig>0</orig><CST>60</CST>
              <vBCSTRet>5108.55</vBCSTRet>
              <pST>19.50</pST>
              <vICMSSubstituto>349.79</vICMSSubstituto>
              <vICMSSTRet>620.82</vICMSSTRet>
            </ICMS60>
          </ICMS>
          <PIS><PISNT><CST>04</CST></PISNT></PIS>
          <COFINS><COFINSNT><CST>04</CST></COFINSNT></COFINS>
        </imposto>
      </det>
      <total>
        <ICMSTot><vProd>4793.53</vProd><vNF>4793.53</vNF></ICMSTot>
      </total>
    </infNFe>
  </NFe>
</nfeProc>`;
}

function xmlNfe567609Virginia() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
  <NFe>
    <infNFe Id="NFe41261100333444000177550010005676091000567609" versao="4.00">
      <ide>
        <cUF>41</cUF><mod>55</mod><serie>1</serie><nNF>567609</nNF>
        <dhEmi>2026-11-11T09:00:00-03:00</dhEmi><tpNF>1</tpNF>
      </ide>
      <emit>
        <CNPJ>00333444000177</CNPJ><xNome>VIRGINIA DISTRIBUIDORA LTDA</xNome>
        <enderEmit><UF>PR</UF></enderEmit><CRT>3</CRT>
      </emit>
      <dest>
        <CNPJ>80815574000157</CNPJ><xNome>EMPRESA ADQUIRENTE PR LTDA</xNome>
        <enderDest><UF>PR</UF></enderDest>
      </dest>
      <det nItem="1">
        <prod>
          <cProd>VG-01</cProd>
          <xProd>ITEM ST ANTERIOR 1 &lt;script&gt;alert(1)&lt;/script&gt;</xProd>
          <NCM>22021000</NCM>
          <CFOP>5405</CFOP>
          <uCom>UN</uCom><qCom>5.0000</qCom><vUnCom>800.0000</vUnCom><vProd>4000.00</vProd>
        </prod>
        <imposto>
          <ICMS>
            <ICMS60>
              <orig>0</orig><CST>60</CST>
              <vBCSTRet>5000.00</vBCSTRet>
              <pST>19.50</pST>
              <vICMSSubstituto>300.00</vICMSSubstituto>
              <vICMSSTRet>1000.00</vICMSSTRet>
            </ICMS60>
          </ICMS>
          <PIS><PISNT><CST>04</CST></PISNT></PIS>
          <COFINS><COFINSNT><CST>04</CST></COFINSNT></COFINS>
        </imposto>
      </det>
      <det nItem="2">
        <prod>
          <cProd>VG-02&lt;img src=x&gt;</cProd>
          <xProd>ITEM ST ANTERIOR 2</xProd>
          <NCM>22021000</NCM>
          <CFOP>5405</CFOP>
          <uCom>UN</uCom><qCom>5.0000</qCom><vUnCom>819.8980</vUnCom><vProd>4099.49</vProd>
        </prod>
        <imposto>
          <ICMS>
            <ICMS60>
              <orig>0</orig><CST>60</CST>
              <vBCSTRet>5203.42</vBCSTRet>
              <pST>19.50</pST>
              <vICMSSubstituto>358.39</vICMSSubstituto>
              <vICMSSTRet>1285.31</vICMSSTRet>
            </ICMS60>
          </ICMS>
          <PIS><PISNT><CST>04</CST></PISNT></PIS>
          <COFINS><COFINSNT><CST>04</CST></COFINSNT></COFINS>
        </imposto>
      </det>
      <total>
        <ICMSTot><vProd>8099.49</vProd><vNF>8099.49</vNF></ICMSTot>
      </total>
    </infNFe>
  </NFe>
</nfeProc>`;
}

// ============================================================================
// E1-V893-1: vFCPST no CMV (0 centavos) + Neutralidade IBS/CBS 2026
// ============================================================================
test('E1-V893-1: NF-e 1359435 (INAB) fecha R$ 7.761,98 com vFCPST, neutraliza IBS/CBS em 2026 e NF-e 256626 fecha R$ 643,74', async () => {
  const restoreFetch = mockFetchOffline();
  try {
    const ext1359435 = extrairDadosXmlNfe(xmlNfe1359435Inab());
    const cpc1359435 = consolidarCustosEntradaCPC16(ext1359435.itens, {
      regime: 'simples',
      destinacao: 'comercializacao',
      anoBase: 2026,
    });
    assert.equal(cpc1359435.custoTotalRealConsolidado, 7761.98);
    assert.equal(cpc1359435.tributosNaoRecuperaveisTotais, 862.23);

    const orq1359435 = await orquestrarAnaliseNfeCompleta({
      xml: xmlNfe1359435Inab(),
      perfilAdquirente: { regime: 'SIMPLES_NACIONAL', simplesOptanteHibrido2027: false },
      destinacaoPadrao: 'comercializacao',
    });

    // Fechamento de 0 centavos entre Orquestrador DAG e CPC 16
    assert.equal(orq1359435.etapas.custosEPrecificacao.cmvLiquidoTotal, 7761.98);
    assert.equal(
      orq1359435.etapas.custosEPrecificacao.comparativoRegimes.SIMPLES_TRADICIONAL.cmvLiquidoTotal,
      cpc1359435.custoTotalRealConsolidado
    );

    // Neutralidade IBS/CBS em 2026 (LC 214/2025 Art. 348, III e OT CFC 01/2026)
    const cred = orq1359435.etapas.creditos;
    assert.equal(cred.statusExtincaoFornecedor, 'NEUTRO_2026');
    assert.equal(cred.camadas.totalDestacadoXml.ibs, 4.46);
    assert.equal(cred.camadas.totalDestacadoXml.cbs, 40.15);
    assert.equal(cred.camadas.totalCreditoAdmitidoRegra.ibs, 0);
    assert.equal(cred.camadas.totalCreditoAdmitidoRegra.cbs, 0);
    assert.equal(cred.camadas.totalCreditoAdmitidoRegra.total, 0);
    assert.equal(cred.camadas.totalCreditoEfetivadoCusto.ibs, 0);
    assert.equal(cred.camadas.totalCreditoEfetivadoCusto.cbs, 0);
    assert.equal(cred.camadas.totalCreditoEfetivadoCusto.total, 0);
    assert.equal(cred.retidoAguardandoExtincaoIbsCbs.total, 0);

    // NF-e 256626 também fecha 0 centavos com vFCPST = 25,00
    const ext256626 = extrairDadosXmlNfe(xmlNfe256626());
    const cpc256626 = consolidarCustosEntradaCPC16(ext256626.itens, {
      regime: 'simples',
      destinacao: 'comercializacao',
      anoBase: 2026,
    });
    const orq256626 = await orquestrarAnaliseNfeCompleta({
      xml: xmlNfe256626(),
      perfilAdquirente: { regime: 'SIMPLES_NACIONAL', simplesOptanteHibrido2027: false },
      destinacaoPadrao: 'comercializacao',
    });
    assert.equal(cpc256626.custoTotalRealConsolidado, 643.74);
    assert.equal(orq256626.etapas.custosEPrecificacao.cmvLiquidoTotal, 643.74);
    assert.equal(
      orq256626.etapas.custosEPrecificacao.comparativoRegimes.SIMPLES_TRADICIONAL.cmvLiquidoTotal,
      643.74
    );
  } finally {
    restoreFetch();
  }
});

// ============================================================================
// E1-V893-2: Comparativo Independente dos 4 Regimes (CST 00/01 vs. CST 10/02)
// ============================================================================
test('E1-V893-2: Comparativo recalcula os 4 regimes independentemente (CST 00/01 vs. bebidas CST 10/02)', async () => {
  const restoreFetch = mockFetchOffline();
  try {
    const xmlNormal2026 = `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">
  <NFe><infNFe Id="NFe41261112345678000199550010000090011000009001" versao="4.00">
    <ide><cUF>41</cUF><mod>55</mod><serie>1</serie><nNF>9001</nNF><dhEmi>2026-10-10T10:00:00-03:00</dhEmi><tpNF>1</tpNF></ide>
    <emit><CNPJ>12345678000199</CNPJ><xNome>FORNECEDOR NORMAL PR</xNome><enderEmit><UF>PR</UF></enderEmit><CRT>3</CRT></emit>
    <dest><CNPJ>80815574000157</CNPJ><xNome>CLIENTE PR</xNome><enderDest><UF>PR</UF></enderDest></dest>
    <det nItem="1">
      <prod><cProd>NORM-01</cProd><xProd>NOTEBOOK CORPORATIVO</xProd><NCM>84713012</NCM><CFOP>5102</CFOP><uCom>UN</uCom><qCom>1.00</qCom><vUnCom>1000.00</vUnCom><vProd>1000.00</vProd></prod>
      <imposto>
        <ICMS><ICMS00><orig>0</orig><CST>00</CST><vBC>1000.00</vBC><pICMS>12.00</pICMS><vICMS>120.00</vICMS></ICMS00></ICMS>
        <PIS><PISAliq><CST>01</CST><vBC>880.00</vBC><pPIS>1.65</pPIS><vPIS>14.52</vPIS></PISAliq></PIS>
        <COFINS><COFINSAliq><CST>01</CST><vBC>880.00</vBC><pCOFINS>7.60</pCOFINS><vCOFINS>66.88</vCOFINS></COFINSAliq></COFINS>
      </imposto>
    </det>
    <total><ICMSTot><vProd>1000.00</vProd><vICMS>120.00</vICMS><vNF>1000.00</vNF></ICMSTot></total>
  </infNFe></NFe>
</nfeProc>`;

    const orqNormal = await orquestrarAnaliseNfeCompleta({
      xml: xmlNormal2026,
      perfilAdquirente: { regime: 'SIMPLES_NACIONAL', simplesOptanteHibrido2027: false },
      destinacaoPadrao: 'comercializacao',
    });
    const compN = orqNormal.etapas.custosEPrecificacao.comparativoRegimes;
    assert.equal(compN.SIMPLES_TRADICIONAL.creditosAproveitados, 0);
    assert.equal(compN.SIMPLES_TRADICIONAL.cmvLiquidoTotal, 1000.0);
    assert.equal(compN.SIMPLES_HIBRIDO_2027.creditosAproveitados, 0);
    assert.equal(compN.SIMPLES_HIBRIDO_2027.cmvLiquidoTotal, 1000.0);
    assert.equal(compN.LUCRO_PRESUMIDO.creditosAproveitados, 120.0);
    assert.equal(compN.LUCRO_PRESUMIDO.cmvLiquidoTotal, 880.0);
    assert.equal(compN.LUCRO_REAL.creditosAproveitados, 201.4);
    assert.equal(compN.LUCRO_REAL.cmvLiquidoTotal, 798.6);

    // Bebidas CST 10 + PIS/COFINS CST 02 (Lei 13.097/2015): sem crédito indevido em Presumido ou Real
    const orqBebidas = await orquestrarAnaliseNfeCompleta({
      xml: xmlNfe1359435Inab(),
      perfilAdquirente: { regime: 'SIMPLES_NACIONAL', simplesOptanteHibrido2027: false },
      destinacaoPadrao: 'comercializacao',
    });
    const compB = orqBebidas.etapas.custosEPrecificacao.comparativoRegimes;
    assert.equal(compB.SIMPLES_TRADICIONAL.cmvLiquidoTotal, 7761.98);
    assert.equal(compB.SIMPLES_HIBRIDO_2027.cmvLiquidoTotal, 7761.98);
    assert.equal(compB.LUCRO_PRESUMIDO.creditosAproveitados, 0);
    assert.equal(compB.LUCRO_PRESUMIDO.cmvLiquidoTotal, 7761.98);
    assert.equal(compB.LUCRO_REAL.creditosAproveitados, 0);
    assert.equal(compB.LUCRO_REAL.cmvLiquidoTotal, 7761.98);

    // Bloqueio normativo de crédito PIS/COFINS quando CST = 02 na revenda comercial mesmo fora de 2201-2203
    const xmlCst02Generico = xmlNormal2026
      .replace('<CST>01</CST><vBC>880.00</vBC><pPIS>1.65</pPIS><vPIS>14.52</vPIS>', '<CST>02</CST><vBC>880.00</vBC><pPIS>2.32</pPIS><vPIS>20.42</vPIS>')
      .replace('<CST>01</CST><vBC>880.00</vBC><pCOFINS>7.60</pCOFINS><vCOFINS>66.88</vCOFINS>', '<CST>02</CST><vBC>880.00</vBC><pCOFINS>10.68</pCOFINS><vCOFINS>93.98</vCOFINS>');
    const orqCst02 = await orquestrarAnaliseNfeCompleta({
      xml: xmlCst02Generico,
      perfilAdquirente: { regime: 'LUCRO_REAL' },
      destinacaoPadrao: 'comercializacao',
    });
    assert.equal(orqCst02.etapas.custosEPrecificacao.comparativoRegimes.LUCRO_REAL.creditosAproveitados, 120.0);
    assert.equal(orqCst02.etapas.custosEPrecificacao.comparativoRegimes.LUCRO_REAL.cmvLiquidoTotal, 880.0);

    // Paridade lib/custos.ts × Orquestrador DAG para CST 02 e CST 73 no Lucro Real (revenda)
    const extCst02 = extrairDadosXmlNfe(xmlCst02Generico);
    const cpcCst02 = consolidarCustosEntradaCPC16(extCst02.itens, {
      regime: 'real',
      destinacao: 'comercializacao',
      anoBase: 2026,
    });
    assert.equal(cpcCst02.impostosRecuperaveisTotais, 120.0);
    assert.equal(cpcCst02.custoTotalRealConsolidado, 880.0);

    const extCst73 = extrairDadosXmlNfe(xmlCst02Generico.replace(/<CST>02<\/CST>/g, '<CST>73</CST>'));
    const cpcCst73 = consolidarCustosEntradaCPC16(extCst73.itens, {
      regime: 'real',
      destinacao: 'comercializacao',
      anoBase: 2026,
    });
    assert.equal(cpcCst73.impostosRecuperaveisTotais, 120.0);
    assert.equal(cpcCst73.custoTotalRealConsolidado, 880.0);
  } finally {
    restoreFetch();
  }
});

// ============================================================================
// E1-V893-3: Bloco Informativo CST 60 no CPC 16 + XSS + Rota API
// ============================================================================
test('E1-V893-3: Bloco informativo CST 60 (NF-es 804127 Acipar e 567609 Virginia) sem alterar CMV, com escape XSS e repasse API', async () => {
  // 1) Acipar 804127
  const ext804127 = extrairDadosXmlNfe(xmlNfe804127Acipar());
  assert.equal(ext804127.itens[0].vBCSTRet, 5108.55);
  assert.equal(ext804127.itens[0].vICMSSubstituto, 349.79);
  assert.equal(ext804127.itens[0].vICMSSTRet, 620.82);
  assert.equal(ext804127.itens[0].pST, 19.5);

  const rel804127 = consolidarCustosEntradaCPC16(ext804127.itens, {
    regime: 'simples',
    destinacao: 'comercializacao',
  });
  assert.equal(rel804127.totalBcStRetXml, 5108.55);
  assert.equal(rel804127.totalIcmsSubstitutoXml, 349.79);
  assert.equal(rel804127.totalIcmsStRetXml, 620.82);
  assert.equal(rel804127.custoTotalRealConsolidado, 4793.53);
  assert.equal(rel804127.tributosNaoRecuperaveisTotais, 0);

  for (const modo of ['resumido', 'detalhado']) {
    const html = gerarRelatorioCustosHtml(rel804127, modo);
    assert.ok(html.includes('Rastreabilidade Informativa de ST Anterior (XML — CST 60 / ICMS60)'));
    assert.ok(html.includes('NÃO altera o CMV nem integra o Custo Real Consolidado (CPC 16, Item 11).'));
    assert.ok(html.includes('<th scope="col"'));
    assert.ok(html.includes('tabular-nums'));
    assert.ok(html.includes('@media print'));
    assert.ok(html.includes('5.108,55'));
    assert.ok(html.includes('349,79'));
    assert.ok(html.includes('620,82'));
  }

  // 2) Virginia 567609 + Escape XSS em xProd/cProd
  const ext567609 = extrairDadosXmlNfe(xmlNfe567609Virginia());
  const rel567609 = consolidarCustosEntradaCPC16(ext567609.itens, {
    regime: 'simples',
    destinacao: 'comercializacao',
  });
  assert.equal(rel567609.totalBcStRetXml, 10203.42);
  assert.equal(rel567609.totalIcmsSubstitutoXml, 658.39);
  assert.equal(rel567609.totalIcmsStRetXml, 2285.31);
  assert.equal(rel567609.custoTotalRealConsolidado, 8099.49);
  assert.equal(rel567609.tributosNaoRecuperaveisTotais, 0);

  const doc567609 = gerarRelatorioCustosDocumentoHtml(rel567609, 'detalhado');
  assert.ok(doc567609.includes('10.203,42'));
  assert.ok(doc567609.includes('658,39'));
  assert.ok(doc567609.includes('2.285,31'));
  assert.equal(doc567609.includes('<script>alert(1)</script>'), false);
  assert.ok(doc567609.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.equal(doc567609.includes('<img src=x>'), false);
  assert.ok(doc567609.includes('&lt;img src=x&gt;'));

  // 3) Ausência do bloco em notas sem CST 60
  const extSemStAnt = extrairDadosXmlNfe(xmlNfe1359435Inab());
  const relSemStAnt = consolidarCustosEntradaCPC16(extSemStAnt.itens, {
    regime: 'simples',
    destinacao: 'comercializacao',
  });
  const htmlSemStAnt = gerarRelatorioCustosHtml(relSemStAnt, 'resumido');
  assert.equal(htmlSemStAnt.includes('Rastreabilidade Informativa de ST Anterior'), false);

  // 4) Repasse dos campos opcionais na rota POST /api/auditoria-relatorio (HTML e TXT) + retrocompatibilidade
  const reqHtml = new Request('http://localhost/api/auditoria-relatorio', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.99.93.1' },
    body: JSON.stringify({
      format: 'html',
      permitirSimulacaoHardcoded: true,
      itensAuditados: rel804127.itens.map((it) => ({
        nItem: it.index,
        cProd: it.cProd,
        xProd: it.xProd,
        ncm: it.ncm,
        vBcStRet: it.vBcStRet,
        vIcmsSubstituto: it.vIcmsSubstituto,
        vIcmsStRet: it.vIcmsStRet,
        pStRet: it.pStRet,
        custoCpc16: {
          valorProdutoLiquido: it.valorBruto,
          freteNfe: 0,
          freteCteFob: 0,
          tributosNaoRecuperaveis: { total: 0 },
          creditosRecuperaveis: { total: 0 },
          cmvLiquidoUnitario: it.custoUnitarioReal,
        },
      })),
      totaisCpc16: {
        valorProdutosBruto: 4793.53,
        freteCteFobTotal: 0,
        tributosNaoRecuperaveisTotal: 0,
        creditosRecuperaveisTotal: 0,
        cmvLiquidoTotal: 4793.53,
        totalBcStRetXml: 5108.55,
        totalIcmsSubstitutoXml: 349.79,
        totalIcmsStRetXml: 620.82,
      },
    }),
  });
  const respHtml = await postAuditoriaRelatorio(reqHtml);
  assert.equal(respHtml.status, 200);
  const bodyHtml = await respHtml.text();
  assert.ok(bodyHtml.includes('Rastreabilidade Informativa de ST Anterior (XML — CST 60 / ICMS60)'));
  assert.ok(bodyHtml.includes('5.108,55'));
  assert.ok(bodyHtml.includes('349,79'));
  assert.ok(bodyHtml.includes('620,82'));

  const reqTxt = new Request('http://localhost/api/auditoria-relatorio', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.99.93.2' },
    body: JSON.stringify({
      format: 'txt',
      permitirSimulacaoHardcoded: true,
      itensAuditados: rel804127.itens.map((it) => ({
        nItem: it.index,
        cProd: it.cProd,
        xProd: it.xProd,
        ncm: it.ncm,
        vBcStRet: it.vBcStRet,
        vIcmsSubstituto: it.vIcmsSubstituto,
        vIcmsStRet: it.vIcmsStRet,
        pStRet: it.pStRet,
        custoCpc16: {
          valorProdutoLiquido: it.valorBruto,
          tributosNaoRecuperaveis: { total: 0 },
          creditosRecuperaveis: { total: 0 },
          cmvLiquidoUnitario: it.custoUnitarioReal,
        },
      })),
    }),
  });
  const respTxt = await postAuditoriaRelatorio(reqTxt);
  assert.equal(respTxt.status, 200);
  const bodyTxt = await respTxt.text();
  assert.ok(bodyTxt.includes('RASTREABILIDADE INFORMATIVA DE ST ANTERIOR'));
  assert.ok(bodyTxt.includes('5.108,55'));

  // Payload legado sem campos CST 60 permanece 200 OK e sem bloco ST anterior
  const reqLegado = new Request('http://localhost/api/auditoria-relatorio', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.99.93.3' },
    body: JSON.stringify({
      format: 'html',
      permitirSimulacaoHardcoded: true,
      itens: [{ cProd: 'LEG-1', xProd: 'Item legado', ncm: '84713012' }],
    }),
  });
  const respLegado = await postAuditoriaRelatorio(reqLegado);
  assert.equal(respLegado.status, 200);
  const bodyLegado = await respLegado.text();
  assert.equal(bodyLegado.includes('Rastreabilidade Informativa de ST Anterior'), false);

  // Sanitização de quebra de linha em nItem no TXT e associação por nItem/cProd (não posicional)
  const reqTxtSan = new Request('http://localhost/api/auditoria-relatorio', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.99.93.4' },
    body: JSON.stringify({
      format: 'txt',
      permitirSimulacaoHardcoded: true,
      itens: [
        { index: 1, cProd: 'A', xProd: 'Item A', ncm: '87082999', vBcStRet: 999.99, vIcmsStRet: 111.11 },
        { index: 2, cProd: 'B', xProd: 'Item B', ncm: '87082999', vBcStRet: 0, vIcmsStRet: 0 },
      ],
      itensAuditados: [
        {
          nItem: '2\r\nINJETADO',
          cProd: 'B',
          xProd: 'Item B',
          ncm: '87082999',
          custoCpc16: { valorProdutoLiquido: 100, tributosNaoRecuperaveis: { total: 0 }, creditosRecuperaveis: { total: 0 }, cmvLiquidoUnitario: 100 },
        },
        {
          nItem: '1\nQUEBRA',
          cProd: 'C-SEM-ST',
          xProd: 'Item Sem ST',
          ncm: '84713012',
          custoCpc16: { valorProdutoLiquido: 50, tributosNaoRecuperaveis: { total: 0 }, creditosRecuperaveis: { total: 0 }, cmvLiquidoUnitario: 50 },
        },
      ],
    }),
  });
  const respTxtSan = await postAuditoriaRelatorio(reqTxtSan);
  assert.equal(respTxtSan.status, 200);
  const bodyTxtSan = await respTxtSan.text();
  // Item B não deve herdar vBcStRet=999.99 do Item A (posicional [0])
  assert.equal(bodyTxtSan.includes('999,99'), false);
  // Quebra de linha injetada em nItem não pode gerar linha nova
  assert.equal(/\nINJETADO/.test(bodyTxtSan), false);

  // nItem sanitizado com ST presente (sem quebra de linha na saída TXT)
  const reqTxtSanComSt = new Request('http://localhost/api/auditoria-relatorio', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '10.99.93.5' },
    body: JSON.stringify({
      format: 'txt',
      permitirSimulacaoHardcoded: true,
      itensAuditados: [
        {
          nItem: '1\r\nLINHA_FALSA',
          cProd: 'ST-SAN',
          xProd: 'Produto ST Sanitizado',
          ncm: '87082999',
          vBcStRet: 100.0,
          vIcmsStRet: 19.5,
          custoCpc16: { valorProdutoLiquido: 80, tributosNaoRecuperaveis: { total: 0 }, creditosRecuperaveis: { total: 0 }, cmvLiquidoUnitario: 80 },
        },
      ],
    }),
  });
  const respTxtSanComSt = await postAuditoriaRelatorio(reqTxtSanComSt);
  assert.equal(respTxtSanComSt.status, 200);
  const bodyTxtSanComSt = await respTxtSanComSt.text();
  assert.ok(bodyTxtSanComSt.includes('Item #1 LINHA_FALSA'));
  assert.equal(/\nLINHA_FALSA/.test(bodyTxtSanComSt), false);
});

// ============================================================================
// E1-V893-4: Fronteira DEP-1 (zero imports node:* em módulos isomórficos)
// ============================================================================
test('E1-V893-4: Fronteira DEP-1 preservada (zero imports node:* em lib/custos.ts e lib/extrator-nfe-types.ts)', async () => {
  for (const relPath of ['lib/custos.ts', 'lib/extrator-nfe-types.ts']) {
    const src = await fs.readFile(join(process.cwd(), relPath), 'utf8');
    assert.equal(
      /from\s+['"]node:/.test(src) || /require\s*\(\s*['"]node:/.test(src),
      false,
      `${relPath} não pode importar módulos node:* (DEP-1)`
    );
  }
});
