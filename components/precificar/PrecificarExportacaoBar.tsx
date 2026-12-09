'use client';

import React from 'react';
import type { PrecificacaoItemInput } from '@/lib/extrator-nfe-types';
import type { ItemFiscalAuditado } from '@/lib/types/item-fiscal-auditado';
import type { DecisaoSaneamentoProduto } from '@/lib/types/persistencia-fiscal';
import type { Empresa, PerfilTributario } from '@/lib/fiscal/perfil-tributario';
import type { ResultadoDetalhado } from '@/lib/precificacao';
import { formatarCnpj } from '@/lib/fiscal/perfil-tributario';

export interface PrecificarExportacaoBarProps {
  empresaAtiva: Empresa | null;
  perfilAtivo: PerfilTributario | null;
  itemAtual: PrecificacaoItemInput;
  itens: PrecificacaoItemInput[];
  itensAtuais: PrecificacaoItemInput[];
  itemIndex: number;
  onChangeItemIndex: (idx: number) => void;
  resultado: ResultadoDetalhado | null;
  carregando: boolean;
  decisaoAtivaItem: DecisaoSaneamentoProduto | null;
  audItemAtivo?: ItemFiscalAuditado;
  ncmEscrituradoEntradaItem: string;
  onExportarHtml: (modo: 'resumido' | 'detalhado') => void;
  onExportarCsv: () => void;
}

export default function PrecificarExportacaoBar({
  empresaAtiva,
  perfilAtivo,
  itemAtual,
  itens,
  itensAtuais,
  itemIndex,
  onChangeItemIndex,
  resultado,
  carregando,
  decisaoAtivaItem,
  audItemAtivo,
  ncmEscrituradoEntradaItem,
  onExportarHtml,
  onExportarCsv,
}: PrecificarExportacaoBarProps) {
  return (
    <>
      <div className="st-page-header">
        <div>
          <div className="st-page-title-row">
            <h2 className="st-page-title">Precificação &amp; Margens</h2>
            <span className="st-badge-norma">CPC 16 (R1)</span>
            <span className="st-badge-norma">LC 214/2025</span>
            <span className="st-badge-norma">SEFA/PR 48/2026</span>
          </div>
          <p className="hint" style={{ margin: '4px 0 0' }}>
            Formação de preço nos 4 regimes com custo real de aquisição, Split Payment e comparativo estratégico B2B.
          </p>
        </div>
      </div>

      {empresaAtiva ? (
        <div
          style={{
            background: 'var(--panel)',
            border: '1px solid var(--accent-blue)',
            borderRadius: 6,
            padding: '10px 14px',
            marginBottom: 16,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            fontSize: 13,
            flexWrap: 'wrap',
            gap: 8,
          }}
        >
          <div>
            🏢 <b>Empresa Ativa:</b> {empresaAtiva.razaoSocial} &middot; CNPJ:{' '}
            <span className="mono">{formatarCnpj(empresaAtiva.cnpj)}</span> &middot; UF: <b>{empresaAtiva.uf}</b> &middot; Regime Sincronizado:{' '}
            <b>{perfilAtivo?.regimeTributario || 'Não configurado'}</b>
            {itemAtual.itemAuditado?.contextoEmpresa?.cnaePrincipal && (
              <> &middot; Atividade: <b>{itemAtual.itemAuditado.contextoEmpresa.perfilAtividade}</b></>
            )}
          </div>
          <span className="badge blue" style={{ fontSize: 11, fontWeight: 600 }}>
            Regime Ativo Conectado ({itemAtual.itemAuditado?.contextoEmpresa?.dataFatoGerador || 'vigente'})
          </span>
        </div>
      ) : (
        <div
          role="status"
          aria-live="polite"
          style={{
            background: 'var(--accent-amber-subtle)',
            border: '1px solid rgba(245, 158, 11, 0.45)',
            color: 'var(--warn)',
            borderRadius: 6,
            padding: '8px 14px',
            marginBottom: 16,
            fontSize: 12.5,
            fontWeight: 600,
          }}
        >
          ⚠️ Nenhuma empresa ativa selecionada: simulação utilizando parâmetros manuais (alíquotas customizadas em useParametrosPrecificacao preservadas).
        </div>
      )}

      <div className="card" style={{ marginBottom: 20 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <h2 style={{ margin: 0 }}>💰 Motor de Precificação & Composição de Custo Real</h2>
            <p className="hint" style={{ margin: '4px 0 0' }}>
              NBC TG 16 / OT CFC 01/2026 · Formação de preço nos 4 regimes com apuração de IBS/CBS e créditos B2B
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn-secundario st-touch-target"
              style={{ fontSize: '13px', padding: '6px 12px', minHeight: '44px' }}
              onClick={() => onExportarHtml('resumido')}
              disabled={!resultado}
              title="Gerar laudo executivo resumido de alta legibilidade para diretoria"
            >
              📄 Exportar Resumido
            </button>
            <button
              type="button"
              className="btn st-touch-target"
              style={{ fontSize: '13px', padding: '8px 16px', minHeight: '44px' }}
              onClick={() => onExportarHtml('detalhado')}
              disabled={!resultado}
              title="Gerar laudo pericial fiscal completo com todas as seções e fundamentações"
            >
              📑 Exportar Detalhado
            </button>
            <button
              type="button"
              className="btn-secundario st-touch-target"
              style={{ fontSize: '13px', padding: '6px 14px', minHeight: '44px' }}
              onClick={onExportarCsv}
              disabled={carregando}
              title="Exportar planilha formatada em CSV para análise em Excel"
            >
              📊 Exportar CSV
            </button>
            {itens.length > 0 && (
              <span className="badge green" style={{ fontSize: '12px', padding: '4px 8px' }}>
                📦 {itens.length} {itens.length === 1 ? 'item da NF-e' : 'itens da NF-e'}
              </span>
            )}
            {(decisaoAtivaItem || (audItemAtivo?.saneamentoNcm?.overrideAtivo && audItemAtivo.saneamentoNcm.ncmSaneadoSaida)) && (
              <span
                data-testid="badge-cadastro-saneado"
                className="badge alta tabular-nums"
                style={{ fontSize: '12px', padding: '4px 8px' }}
                title={decisaoAtivaItem?.justificativaLegal || audItemAtivo?.saneamentoNcm?.orientacaoOperacional}
              >
                ✓ Cadastro Saneado Aplicado (XML: {ncmEscrituradoEntradaItem.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1.$2.$3')})
              </span>
            )}
          </div>
        </div>

        {itens.length > 1 && (
          <div style={{ marginTop: 14, padding: 10, background: 'var(--bg-subtle)', borderRadius: 6 }}>
            <label htmlFor="select-item-nfe" style={{ fontWeight: 600, marginRight: 10 }}>
              Selecione o produto da nota para precificar:
            </label>
            <select
              id="select-item-nfe"
              value={itemIndex}
              onChange={(e) => onChangeItemIndex(Number(e.target.value))}
              style={{ maxWidth: 480, minHeight: '44px' }}
            >
              {itensAtuais.map((it, idx) => (
                <option key={idx} value={idx}>
                  #{it.index || idx + 1} - {it.codigo} | {it.descricao.slice(0, 45)}... (NCM: {it.ncm})
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
    </>
  );
}
