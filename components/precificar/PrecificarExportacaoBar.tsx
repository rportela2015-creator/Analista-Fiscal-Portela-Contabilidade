'use client';

import React from 'react';
import {
  resolverDescricaoComercialItem,
  type PrecificacaoItemInput,
} from '@/lib/extrator-nfe-types';
import type { ItemFiscalAuditado } from '@/lib/types/item-fiscal-auditado';
import type { DecisaoSaneamentoProduto } from '@/lib/types/persistencia-fiscal';
import type { Empresa, PerfilTributario } from '@/lib/fiscal/perfil-tributario';
import type { ResultadoDetalhado } from '@/lib/precificacao';
import { formatarCnpj } from '@/lib/fiscal/perfil-tributario';
import { ExportMenuDropdown } from '@/components/ui';

function formatarRegimeSincronizado(perfil?: PerfilTributario | null): string | null {
  const raw = String(perfil?.regimeTributario || '').trim();
  if (!raw) return null;
  if (raw === 'SIMPLES_HIBRIDO' || (raw === 'SIMPLES_NACIONAL' && perfil?.simplesOptanteHibrido2027)) {
    return 'Simples Híbrido';
  }
  if (raw === 'SIMPLES_NACIONAL') return 'Simples Nacional';
  if (raw === 'LUCRO_PRESUMIDO') return 'Lucro Presumido';
  if (raw === 'LUCRO_REAL') return 'Lucro Real';
  if (raw === 'MEI') return 'MEI';
  return raw;
}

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

      {empresaAtiva ? (() => {
        const regimeSincronizado = formatarRegimeSincronizado(perfilAtivo);
        return (
          <div
            style={{
              background: 'var(--panel)',
              border: '1px solid var(--border-medium)',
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
              <span className="mono">{formatarCnpj(empresaAtiva.cnpj)}</span> &middot; UF: <b>{empresaAtiva.uf}</b> &middot; Regime:{' '}
              <b>{regimeSincronizado || 'Simulação local (sem perfil cadastrado)'}</b>
              {itemAtual.itemAuditado?.contextoEmpresa?.cnaePrincipal && (
                <> &middot; Atividade: <b>{itemAtual.itemAuditado.contextoEmpresa.perfilAtividade}</b></>
              )}
            </div>
            <span className={`badge ${regimeSincronizado ? 'blue' : 'amber'}`} style={{ fontSize: 11, fontWeight: 600 }}>
              {regimeSincronizado
                ? `Regime Ativo Conectado (${itemAtual.itemAuditado?.contextoEmpresa?.dataFatoGerador || 'vigente'})`
                : 'Simulação local (sem perfil cadastrado)'}
            </span>
          </div>
        );
      })() : (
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
            <ExportMenuDropdown
              label="Exportar"
              dataTestId="btn-exportar-menu-precificar"
              items={[
                {
                  id: 'laudo-detalhado',
                  label: 'Laudo Detalhado (HTML/PDF)',
                  onSelect: () => onExportarHtml('detalhado'),
                  disabled: !resultado,
                  title: 'Gerar laudo pericial fiscal completo com todas as seções e fundamentações',
                },
                {
                  id: 'laudo-resumido',
                  label: 'Laudo Resumido (Executivo)',
                  onSelect: () => onExportarHtml('resumido'),
                  disabled: !resultado,
                  title: 'Gerar laudo executivo resumido para diretoria',
                },
                {
                  id: 'planilha-csv',
                  label: 'Exportar Planilha CSV',
                  onSelect: onExportarCsv,
                  disabled: carregando,
                  title: 'Exportar formação de preço em planilha CSV para Excel',
                },
              ]}
            />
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
              {itensAtuais.map((it, idx) => {
                const descCom = resolverDescricaoComercialItem(it.descricao, it.infAdProd);
                return (
                  <option key={idx} value={idx}>
                    #{it.index || idx + 1} - {it.codigo} | {descCom.titulo.slice(0, 52)} (NCM: {it.ncm})
                  </option>
                );
              })}
            </select>
          </div>
        )}
      </div>
    </>
  );
}
