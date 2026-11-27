import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { createApi, mapCustomers, incidentEvidence } from './api.js';
import './styles.css';

const pages = typeof __RECORDED_PAGES__ !== 'undefined' && __RECORDED_PAGES__;
const mock = pages || new URLSearchParams(location.search).get('mock') === '1';
const api = createApi(mock, { stop: new URLSearchParams(location.search).get('stop') === '1' });

function Root() {
  const [data, setData] = useState({ customers: [], commands: [], bench: null, agentRun: null, loading: true, connected: false, mock, pages });
  const lock = useRef(false);
  const directory = useRef([]);
  const live = useRef(false);
  const update = patch => setData(current => ({ ...current, ...patch }));
  const readState = async () => {
    try {
      const state = await api('state');
      live.current = state.mode === 'live';
      const customers = mapCustomers(state, directory.current);
      update({ customers, mode: state.mode, connected: true, evaluatedAt: new Date().toISOString(), serverBusy: state.busy });
      return state;
    } catch (error) { update({ connected: false }); throw error; }
  };
  const evidence = async () => {
    if (live.current) return;
    try { update({ ...incidentEvidence((await api('incident')).incident), evidenceError: '' }); }
    catch (error) { update({ evidenceError: error.message }); }
  };
  const load = async () => {
    if (lock.current) return;
    lock.current = true;
    update({ loading: true, error: '', plan: null, applied: null, broad: null, simulations: {} });
    try {
      directory.current = await api('customers');
      await readState();
      await evidence();
      await Promise.all([
        api('bench').then(result => update({ bench: result.results })).catch(() => update({ bench: null })),
        api('agent-run').then(result => update({ agentRun: result.agentRun })).catch(() => update({ agentRun: null })),
      ]);
    } catch (error) { update({ error: error.message, connected: false }); }
    finally { lock.current = false; update({ loading: false }); }
  };
  useEffect(() => { load(); }, []);
  const action = async (name, task) => {
    if (lock.current) return;
    lock.current = true;
    update({ busy: name, error: '' });
    try { return await task(); }
    catch (error) {
      if (error.code === 4 && ['plan', 'broad'].includes(name)) {
        update({ plan: null, broad: { code: 4, message: error.message, ids: [] } });
        return null;
      }
      update({ error: error.message, ...(name === 'apply' ? { plan: null } : {}) });
      if (name === 'apply') await readState().catch(() => {});
      return null;
    } finally { lock.current = false; update({ busy: '' }); }
  };
  return <App data={data} onReload={load}
    onSimulate={mode => action('simulate', async () => {
      const result = await api('simulate', { mode });
      result.customersTouched = result.customers.filter(c => {
        const before = data.customers.find(b => b.id === c.identifier);
        return before && (before.status === 'rescued' ? c.enabled : !c.enabled);
      }).length;
      update({ simulations: { ...data.simulations, [mode]: result } });
      return result;
    })}
    onPlan={() => action('plan', async () => {
      update({ plan: null, broad: null });
      const plan = await api('plan', {}); update({ plan }); return plan;
    })}
    onApprove={() => action('apply', async () => {
      const { signature, ...plan } = data.plan;
      const applied = await api('apply', { approvedBy: 'Mai', ...(live.current ? { plan, signature } : {}) });
      if (applied.status !== 'applied') throw new Error('Apply was not verified. Reload customer status.');
      // The verified apply response is sufficient even if a subsequent fetch fails.
      update({ customers: mapCustomers(applied.after, directory.current), applied, plan: null, evaluatedAt: new Date().toISOString() });
      if (live.current) update({ ...incidentEvidence(applied.incident), evidenceError: '' });
      const state = await readState();
      if (mapCustomers(state, directory.current).some(c => !['healthy', 'rescued'].includes(c.status))) throw new Error('Latest export checks are not all healthy. Inspect the incident.');
      if (state.customers.length !== applied.after.customers.length || applied.after.customers.some(expected => !state.customers.some(c => c.identifier === expected.identifier && c.enabled === expected.enabled && c.probe.exporter === expected.probe.exporter))) {
        throw new Error('Customer state changed after verification. Inspect the incident and reload.');
      }
      await evidence(); return applied;
    })}
    onBroad={() => action('broad', async () => {
      update({ plan: null, broad: null });
      try { await api('plan-broad', {}); throw new Error('The broad rule was not blocked. Nothing applied.'); }
      catch (error) {
        if (error.code !== 3) throw error;
        const ids = error.message.match(/healthy \(([^)]*)\)/)?.[1]?.split(',') || [];
        const broad = { code: error.code, message: error.message, ids }; update({ broad }); return broad;
      }
    })}
    onNoisy={mock ? () => action('plan', async () => {
      await api('scenario', { name: 'noisy' });
      update({ plan: null, applied: null, broad: null, simulations: {} });
      directory.current = await api('customers');
      await readState(); await evidence();
      await api('plan', {});
    }) : undefined}
    onReset={() => action('reset', async () => {
      await api('reset', {});
      update({ plan: null, applied: null, broad: null, simulations: {}, ...incidentEvidence(null), evidenceError: '' });
      directory.current = await api('customers');
      await readState(); await evidence(); return true;
    })} />;
}

createRoot(document.getElementById('root')).render(<Root />);
