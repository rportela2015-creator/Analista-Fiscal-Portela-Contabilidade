'use client';

import React, { useState } from 'react';
import PrecificarEntradaCpc16Card from './PrecificarEntradaCpc16Card';
import PrecificarDualStack2027Card from './PrecificarDualStack2027Card';
import PrecificarAdrcStCard from './PrecificarAdrcStCard';
import PrecificarDrawerTecnico, { type DrawerTecnicoTabId } from './PrecificarDrawerTecnico';
import type { RegimeEmpresaAdrcSt } from '@/lib/engine/adrc-st-pr';

export interface PrecificarGovernancaBeneficiosCardProps {
  section?: 'catalogo' | 'drawer' | 'ambos';
  catalogoNormasId?: string;
  fontesOficiais?: Array<{
    id: string;
    norma: string;
    tema: string;
    vigencia: string;
    status: string;
  }>;
  drawerTecnicoId?: string;
  drawerTecnicoAberto?: boolean;
  onFecharDrawerTecnico?: () => void;
  drawerTabAtiva?: DrawerTecnicoTabId;
  onTabChange?: (tab: DrawerTecnicoTabId) => void;
  subtitleDrawer?: string;
  entradaBaseProps?: Omit<React.ComponentProps<typeof PrecificarEntradaCpc16Card>, 'section' | 'premissasSectionId'>;
  dualStackBaseProps?: Omit<React.ComponentProps<typeof PrecificarDualStack2027Card>, 'section'>;
  ncmAtivo?: string;
  premissasAdrcSt?: {
    regimeEmpresa: RegimeEmpresaAdrcSt;
    aliquotaIcmsInicialPct: number;
    aliquotaFecopInicialPct: number;
    bcIcmsStUnitInicial: number;
    icmsStSuportadoUnitInicial: number;
    precoVendaUnitarioB2cInicial: number;
    mvaOriginalInicialPct: number;
  };
}

export default function PrecificarGovernancaBeneficiosCard({
  section = 'ambos',
  catalogoNormasId = 'catalogo-normas',
  fontesOficiais = [],
  drawerTecnicoId = 'drawer-tecnico',
  drawerTecnicoAberto = false,
  onFecharDrawerTecnico = () => {},
  drawerTabAtiva = 'todos',
  onTabChange = () => {},
  subtitleDrawer = '',
  entradaBaseProps,
  dualStackBaseProps,
  ncmAtivo = '',
  premissasAdrcSt,
}: PrecificarGovernancaBeneficiosCardProps) {
  const [expandirMarcoLegal, setExpandirMarcoLegal] = useState<boolean>(false);

  return (
    <>
      {(section === 'catalogo' || section === 'ambos') && (
        <>
          <div style={{ marginTop: 12, textAlign: 'right' }}>
            <button
              type="button"
              className="btn-secundario st-touch-target"
              aria-expanded={expandirMarcoLegal}
              aria-controls={catalogoNormasId}
              style={{ fontSize: '0.8rem', padding: '6px 12px', minHeight: '44px' }}
              onClick={() => setExpandirMarcoLegal((prev) => !prev)}
            >
              {expandirMarcoLegal ? '▲ Ocultar Catálogo Completo' : '▼ Ver Catálogo de 28 Normas Oficiais'}
            </button>
          </div>

          {expandirMarcoLegal && (
            <div id={catalogoNormasId} className="card" style={{ marginTop: 10 }}>
              <div style={{ maxHeight: 320, overflowY: 'auto', border: '1px solid var(--border-muted)', borderRadius: 6 }}>
                <table style={{ width: '100%', fontSize: '11.5px', borderCollapse: 'collapse' }}>
                  <thead style={{ position: 'sticky', top: 0, background: 'var(--bg-card-subtle)', zIndex: 1 }}>
                    <tr>
                      <th style={{ padding: '6px 8px', borderBottom: '1px solid var(--border-medium)' }}>ID</th>
                      <th style={{ padding: '6px 8px', borderBottom: '1px solid var(--border-medium)' }}>Norma</th>
                      <th style={{ padding: '6px 8px', borderBottom: '1px solid var(--border-medium)' }}>Tema</th>
                      <th style={{ padding: '6px 8px', borderBottom: '1px solid var(--border-medium)' }}>Vigência</th>
                      <th style={{ padding: '6px 8px', borderBottom: '1px solid var(--border-medium)' }}>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {fontesOficiais.map((f) => (
                      <tr key={f.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                        <td style={{ padding: '6px 8px', fontFamily: 'monospace', fontWeight: 600 }}>{f.id}</td>
                        <td style={{ padding: '6px 8px' }}>{f.norma}</td>
                        <td style={{ padding: '6px 8px' }}>{f.tema}</td>
                        <td style={{ padding: '6px 8px' }}>{f.vigencia}</td>
                        <td style={{ padding: '6px 8px' }}>
                          <span className={`badge ${f.status === 'confirmado' ? 'green' : 'grey'}`}>
                            {f.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {(section === 'drawer' || section === 'ambos') && entradaBaseProps && dualStackBaseProps && premissasAdrcSt && (
        <PrecificarDrawerTecnico
          drawerId={drawerTecnicoId}
          isOpen={drawerTecnicoAberto}
          onClose={onFecharDrawerTecnico}
          activeTab={drawerTabAtiva}
          onTabChange={onTabChange}
          subtitle={subtitleDrawer}
          contratoCpc16Node={
            <PrecificarEntradaCpc16Card
              section="contratoCpc16"
              premissasSectionId="sec-premissas-rastreabilidade-drawer"
              {...entradaBaseProps}
            />
          }
          beneficiosNode={
            <PrecificarEntradaCpc16Card
              section="beneficios"
              premissasSectionId="sec-premissas-rastreabilidade-drawer-ben"
              {...entradaBaseProps}
            />
          }
          dualStackNode={
            <PrecificarDualStack2027Card section="dualStack" {...dualStackBaseProps} />
          }
          adrcStNode={
            <PrecificarAdrcStCard
              ncmAtivo={ncmAtivo}
              regimeEmpresa={premissasAdrcSt.regimeEmpresa}
              aliquotaIcmsInicialPct={premissasAdrcSt.aliquotaIcmsInicialPct}
              aliquotaFecopInicialPct={premissasAdrcSt.aliquotaFecopInicialPct}
              bcIcmsStUnitInicial={premissasAdrcSt.bcIcmsStUnitInicial}
              icmsStSuportadoUnitInicial={premissasAdrcSt.icmsStSuportadoUnitInicial}
              precoVendaUnitarioB2cInicial={premissasAdrcSt.precoVendaUnitarioB2cInicial}
              mvaOriginalInicialPct={premissasAdrcSt.mvaOriginalInicialPct}
            />
          }
        />
      )}
    </>
  );
}
