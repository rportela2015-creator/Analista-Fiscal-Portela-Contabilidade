'use client';

import React from 'react';
import type { DestinacaoMercadoria, RegimeTributario } from '@/lib/marco-legal';
import type { CrtEmitente, PerfilClienteSaida } from '@/lib/precificacao';
import type { CenarioFiscalEmpresaPersistido } from '@/lib/types/persistencia-fiscal';
import PrecificarParametrosForm from './PrecificarParametrosForm';

export interface PrecificarCenarioCardProps {
  cenarioBodyId: string;
  cenarioAberto: boolean;
  onToggleCenario: () => void;
  erroCenario: string | null;
  salvandoCenario: boolean;
  carregandoCenario: boolean;
  cenarioSalvoRecentemente: boolean;
  cenarioPersistido: CenarioFiscalEmpresaPersistido | null;
  regime: RegimeTributario;
  setRegime: (val: RegimeTributario) => void;
  ano: number;
  setAno: (val: number) => void;
  ufOrigem: string;
  setUfOrigem: (val: string) => void;
  ufDestino: string;
  setUfDestino: (val: string) => void;
  margemAlvo: number;
  setMargemAlvo: (val: number) => void;
  despesasVar: number;
  setDespesasVar: (val: number) => void;
  rbt12: number;
  setRbt12: (val: number) => void;
  documentoInidoneo: boolean;
  setDocumentoInidoneo: (val: boolean) => void;
  incluirIbsCbsBcIcms: boolean;
  setIncluirIbsCbsBcIcms: (val: boolean) => void;
  splitPaymentAtivo?: boolean;
  setSplitPaymentAtivo?: (val: boolean) => void;
  perfilSaida?: PerfilClienteSaida;
  setPerfilSaida?: (val: PerfilClienteSaida) => void;
  feedbackCenario?: string | null;
  destinacao?: DestinacaoMercadoria;
  setDestinacao?: (val: DestinacaoMercadoria) => void;
  crtEmitente?: CrtEmitente;
  setCrtEmitente?: (val: CrtEmitente) => void;
  origemMercadoria?: string;
  setOrigemMercadoria?: (val: string) => void;
  modFrete?: '0' | '1';
  setModFrete?: (val: '0' | '1') => void;
}

export default function PrecificarCenarioCard({
  cenarioBodyId,
  cenarioAberto,
  onToggleCenario,
  erroCenario,
  salvandoCenario,
  carregandoCenario,
  cenarioSalvoRecentemente,
  cenarioPersistido,
  regime,
  setRegime,
  ano,
  setAno,
  ufOrigem,
  setUfOrigem,
  ufDestino,
  setUfDestino,
  margemAlvo,
  setMargemAlvo,
  despesasVar,
  setDespesasVar,
  rbt12,
  setRbt12,
  documentoInidoneo,
  setDocumentoInidoneo,
  incluirIbsCbsBcIcms,
  setIncluirIbsCbsBcIcms,
  splitPaymentAtivo = true,
  setSplitPaymentAtivo,
  perfilSaida = 'B2B',
  setPerfilSaida,
  feedbackCenario = null,
  destinacao,
  setDestinacao,
  crtEmitente,
  setCrtEmitente,
  origemMercadoria,
  setOrigemMercadoria,
  modFrete,
  setModFrete,
}: PrecificarCenarioCardProps) {
  return (
    <div className="card" data-testid="card-cenario-fiscal" style={{ width: '100%', marginBottom: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <h3 style={{ margin: 0 }}>1. CENÁRIO FISCAL DA EMPRESA</h3>
          <span
            role="status"
            aria-live="polite"
            data-testid="status-persistencia-cenario"
            className={`badge ${erroCenario ? 'red' : salvandoCenario ? 'yellow' : 'green'} tabular-nums`}
            style={{ fontSize: '11px' }}
          >
            {erroCenario
              ? `⚠️ Erro: ${erroCenario}`
              : salvandoCenario
                ? '⏳ Salvando cenário...'
                : carregandoCenario
                  ? '⏳ Carregando...'
                  : cenarioSalvoRecentemente || cenarioPersistido
                    ? '✓ Cenário salvo (Persistido)'
                    : '✓ Persistido'}
          </span>
        </div>

        <div className="tabular-nums" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span className="badge grey mono" style={{ fontSize: '11px' }}>
            {regime.toUpperCase()} · {perfilSaida} · {ano} · {ufOrigem} → {ufDestino}
          </span>
          <span className="badge grey mono" style={{ fontSize: '11px' }}>
            Margem {margemAlvo}% · Desp {despesasVar}% · RBT12 R$ {rbt12.toLocaleString('pt-BR')}
          </span>
          {setPerfilSaida && (
            <button
              type="button"
              data-testid="toggle-perfil-saida-cenario"
              className={perfilSaida === 'B2B' ? 'btn st-touch-target' : 'btn-secundario st-touch-target'}
              aria-pressed={perfilSaida === 'B2C'}
              onClick={() => setPerfilSaida(perfilSaida === 'B2B' ? 'B2C' : 'B2B')}
              style={{ fontSize: '0.8rem', padding: '6px 12px', minHeight: '44px' }}
            >
              {perfilSaida === 'B2B' ? '🏢 Saída B2B (Contribuinte)' : '🛒 Saída B2C (Cons. Final)'}
            </button>
          )}
          {setSplitPaymentAtivo && (
            <button
              type="button"
              data-testid="toggle-split-payment-cenario"
              className={splitPaymentAtivo ? 'btn st-touch-target' : 'btn-secundario st-touch-target'}
              aria-pressed={splitPaymentAtivo}
              onClick={() => setSplitPaymentAtivo(!splitPaymentAtivo)}
              style={{ fontSize: '0.8rem', padding: '6px 12px', minHeight: '44px' }}
            >
              {splitPaymentAtivo ? '🏦 Com Split Payment' : '📄 Sem Split Payment'}
            </button>
          )}
          <button
            type="button"
            data-testid="toggle-cenario-fiscal"
            className="btn-secundario st-touch-target"
            aria-expanded={cenarioAberto}
            aria-controls={cenarioBodyId}
            onClick={onToggleCenario}
            style={{ fontSize: '0.8rem', padding: '6px 12px', minHeight: '44px' }}
          >
            {cenarioAberto ? '▲ Fechar Cenário Fiscal' : '▼ Configurar Cenário Fiscal'}
          </button>
        </div>
      </div>

      {feedbackCenario && (
        <div
          role="status"
          aria-live="polite"
          data-testid="feedback-cenario-precificar"
          style={{ marginTop: 8, fontSize: 12, color: 'var(--ok)', fontWeight: 600 }}
        >
          {feedbackCenario}
        </div>
      )}

      {setDestinacao && setCrtEmitente && setOrigemMercadoria && setModFrete && (
        <details
          data-testid="detalhes-operacao-gerencial"
          style={{
            marginTop: 10,
            paddingTop: 8,
            borderTop: '1px solid var(--border-subtle)',
          }}
        >
          <summary
            style={{
              cursor: 'pointer',
              fontSize: 12,
              fontWeight: 600,
              color: 'var(--ink-2)',
              minHeight: '44px',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <span>Parâmetros da Operação (Destinação, CRT Fornecedor, Origem e Frete)</span>
            <span className="badge grey mono" style={{ fontSize: 10.5 }}>
              {destinacao === 'comercializacao'
                ? 'Revenda'
                : destinacao === 'industrializacao'
                  ? 'Industrialização'
                  : destinacao === 'uso_consumo'
                    ? 'Uso e Consumo'
                    : 'Ativo Imobilizado'}{' '}
              ·{' '}
              {String(crtEmitente) === 'simples_hibrido'
                ? 'Simples Híbrido'
                : String(crtEmitente) === '1'
                  ? 'CRT 1 (SN)'
                  : String(crtEmitente) === '2'
                    ? 'CRT 2 (SN Sublimite)'
                    : String(crtEmitente) === '4'
                      ? 'CRT 4 (MEI)'
                      : 'CRT 3 (Normal)'}{' '}
              · Origem {origemMercadoria} · {modFrete === '1' ? 'FOB' : 'CIF'}
            </span>
          </summary>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
              gap: 10,
              paddingTop: 8,
            }}
          >
            <label style={{ fontSize: 12, fontWeight: 600 }}>
              <span style={{ display: 'block', marginBottom: 4 }}>Destinação</span>
              <select
                aria-label="Destinação da mercadoria"
                value={destinacao}
                onChange={(e) => setDestinacao(e.target.value as DestinacaoMercadoria)}
                style={{ width: '100%', minHeight: '44px' }}
              >
                <option value="comercializacao">Revenda (Comercialização)</option>
                <option value="industrializacao">Industrialização</option>
                <option value="uso_consumo">Uso e Consumo</option>
                <option value="ativo_imobilizado">Ativo Imobilizado</option>
              </select>
            </label>
            <label style={{ fontSize: 12, fontWeight: 600 }}>
              <span style={{ display: 'block', marginBottom: 4 }}>CRT Fornecedor</span>
              <select
                aria-label="CRT do fornecedor"
                value={String(crtEmitente)}
                onChange={(e) => setCrtEmitente(e.target.value as CrtEmitente)}
                style={{ width: '100%', minHeight: '44px' }}
              >
                <option value="3">3 - Regime Normal</option>
                <option value="simples_hibrido">Simples Híbrido</option>
                <option value="1">1 - Simples Nacional</option>
                <option value="2">2 - SN Sublimite</option>
                <option value="4">4 - MEI</option>
              </select>
            </label>
            <label style={{ fontSize: 12, fontWeight: 600 }}>
              <span style={{ display: 'block', marginBottom: 4 }}>Origem Mercadoria</span>
              <select
                aria-label="Origem da mercadoria"
                value={origemMercadoria}
                onChange={(e) => setOrigemMercadoria(e.target.value)}
                style={{ width: '100%', minHeight: '44px' }}
              >
                <option value="0">0 - Nacional</option>
                <option value="1">1 - Imp. Direta (4%)</option>
                <option value="2">2 - Mercado Interno Imp. (4%)</option>
                <option value="3">3 - Conteúdo Imp. &gt; 40%</option>
                <option value="8">8 - Conteúdo Imp. &gt; 70%</option>
              </select>
            </label>
            <label style={{ fontSize: 12, fontWeight: 600 }}>
              <span style={{ display: 'block', marginBottom: 4 }}>Modalidade Frete</span>
              <select
                aria-label="Modalidade de frete"
                value={modFrete}
                onChange={(e) => setModFrete(e.target.value as '0' | '1')}
                style={{ width: '100%', minHeight: '44px' }}
              >
                <option value="0">0 - Frete CIF (Remetente)</option>
                <option value="1">1 - Frete FOB (Destinatário)</option>
              </select>
            </label>
          </div>
        </details>
      )}

      <div id={cenarioBodyId} hidden={!cenarioAberto} style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid var(--border-muted)' }}>
        <PrecificarParametrosForm
          mode="cenario"
          compactContainer
          regime={regime}
          setRegime={setRegime}
          ano={ano}
          setAno={setAno}
          ufOrigem={ufOrigem}
          setUfOrigem={setUfOrigem}
          ufDestino={ufDestino}
          setUfDestino={setUfDestino}
          margemAlvo={margemAlvo}
          setMargemAlvo={setMargemAlvo}
          despesasVar={despesasVar}
          setDespesasVar={setDespesasVar}
          rbt12={rbt12}
          setRbt12={setRbt12}
          documentoInidoneo={documentoInidoneo}
          setDocumentoInidoneo={setDocumentoInidoneo}
          incluirIbsCbsBcIcms={incluirIbsCbsBcIcms}
          setIncluirIbsCbsBcIcms={setIncluirIbsCbsBcIcms}
          perfilSaida={perfilSaida}
          setPerfilSaida={setPerfilSaida}
        />
      </div>
    </div>
  );
}
