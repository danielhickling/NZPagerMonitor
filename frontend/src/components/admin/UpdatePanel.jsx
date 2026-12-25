import { useState, useEffect, useRef } from 'react';
import { RefreshCw, CheckCircle, AlertCircle, GitCommit, Loader } from 'lucide-react';
import { adminFetchUpdateStatus } from '../../utils/api.js';
import DependencyInventory from './DependencyInventory.jsx';

const BASE           = import.meta.env.VITE_BACKEND_URL || '';

function getToken() { return localStorage.getItem('pm_token') || ''; }

export default function UpdatePanel() {
  const [localInfo,  setLocalInfo]  = useState(null);   // { version, localHash, localDate, localCommits, updateEnv }
  const [remoteInfo, setRemoteInfo] = useState(null);   // { sha, date } from GitHub
  const [loading,    setLoading]    = useState(true);
  const [error,      setError]      = useState(null);

  const [status,  setStatus]  = useState('idle'); // idle | running | restarting | done | error
  const [logLines, setLogLines] = useState([]);
  const scrollRef = useRef(null);
  const restartSha = useRef(null);
  const updateEnv = localInfo?.updateEnv || { mode: 'host', supported: false, reason: null, commands: [] };

  // ── Fetch version info ──────────────────────────────────────────────────────
  const fetchInfo = async () => {
    setLoading(true);
    setError(null);
    setRemoteInfo(null);
    setLocalInfo(null);
    try {
      const local = await adminFetchUpdateStatus();
      setLocalInfo(local);
      setRemoteInfo(local.remoteInfo || null);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchInfo(); }, []);

  // ── Auto-scroll log ─────────────────────────────────────────────────────────
  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [logLines]);

  // ── Poll for server back up after restart ───────────────────────────────────
  useEffect(() => {
    if (status !== 'restarting' || !restartSha.current) return;
    let tries = 0;
    const poll = setInterval(async () => {
      tries++;
      try {
        const r = await fetch(`${BASE}/health`, { cache: 'no-store' });
        const health = r.ok ? await r.json() : null;
        if (health?.ok && health.gitHash === restartSha.current) { clearInterval(poll); window.location.reload(); }
      } catch (_) {}
      if (tries > 60) {
        clearInterval(poll);
        setLogLines(p => [...p, { text: 'New service did not confirm its Git commit. Check systemctl and journalctl over SSH before retrying.', err: true }]);
        setStatus('error');
      }
    }, 2000);
    return () => clearInterval(poll);
  }, [status]);

  // ── Run update ──────────────────────────────────────────────────────────────
  const startUpdate = async () => {
    if (!remoteInfo?.sha || !updateEnv.supported || !localInfo?.updateAvailable) return;
    if (!confirm('Install the latest NZ Pager Monitor commit from GitHub? The application will be backed up and restarted. Reception will briefly pause.')) return;
    restartSha.current = null;
    setStatus('running');
    setLogLines([]);

    try {
      const res = await fetch(`${BASE}/admin/update`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${getToken()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ sha: remoteInfo.sha }),
      });
      if (!res.ok) {
        let msg = `Update failed (${res.status})`;
        try {
          const body = await res.json();
          msg = body?.error || msg;
        } catch (_) {}
        setLogLines([{ text: msg, err: true }]);
        setStatus('error');
        return;
      }

      const reader  = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const parts = buf.split('\n\n');
        buf = parts.pop();
        for (const part of parts) {
          const raw = part.replace(/^data:\s*/, '').trim();
          if (!raw || raw.startsWith(':')) continue;
          try {
            const obj = JSON.parse(raw);
            if      (obj.type === 'log')        setLogLines(p => [...p, { text: obj.text, err: !!obj.err }]);
            else if (obj.type === 'restarting') { restartSha.current = obj.sha; setStatus('restarting'); }
            else if (obj.type === 'error')      { setLogLines(p => [...p, { text: obj.text, err: true }]); setStatus('error'); }
          } catch (_) {}
        }
      }
      if (!restartSha.current) setStatus(p => p === 'running' ? 'error' : p);
    } catch (e) {
      // If status is already 'restarting', the disconnect is expected
      if (!restartSha.current) {
        setStatus('error');
        setLogLines(p => [...p, { text: e.message, err: true }]);
      }
    }
  };

  // ── Derived state ───────────────────────────────────────────────────────────
  const canCompare = Boolean(localInfo?.localCommits && remoteInfo?.sha);
  const upToDate   = canCompare && !localInfo.pendingRestart && localInfo.localCommits === remoteInfo.sha;
  const hasUpdate  = canCompare && !!localInfo?.updateAvailable;
  const localShort = localInfo?.localHash;
  const remShort   = remoteInfo?.sha?.slice(0, 7);
  const localDateF = localInfo?.localDate  ? new Date(localInfo.localDate).toLocaleDateString()  : '—';

  const col = v => `var(--accent-${v})`;

  return (
    <div style={{ maxWidth: '720px' }}>
      <h2 style={{ fontSize: '1rem', fontWeight: 700, color: 'var(--text-1)', marginBottom: '1.25rem' }}>
        NZ Pager Monitor — System Update
      </h2>
      <div style={{ fontSize: '0.78rem', color: 'var(--text-2)', marginBottom: '1rem' }}>
        Source: <a href="https://github.com/danielhickling/NZPagerMonitor" target="_blank" rel="noopener noreferrer">danielhickling/NZPagerMonitor</a> · main
      </div>

      {/* ── Version status card ─────────────────────────────────────── */}
      <div style={{ background: 'var(--bg-1)', border: '1px solid var(--border)',
        borderRadius: '0.6rem', padding: '1rem 1.25rem', marginBottom: '1.25rem' }}>

        {loading && (
          <div style={{ color: 'var(--text-3)', fontSize: '0.82rem', display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
            <Loader size={13} style={{ animation: 'spin 1s linear infinite' }} /> Checking versions…
          </div>
        )}

        {error && !loading && (
          <div style={{ color: col('red'), fontSize: '0.82rem' }}>
            <AlertCircle size={13} style={{ marginRight: '0.4rem' }} />
            {error}
          </div>
        )}

        {!loading && localInfo && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem 2rem' }}>
            {/* Installed */}
            <div>
              <div style={{ fontSize: '0.65rem', textTransform: 'uppercase', letterSpacing: '0.08em',
                color: 'var(--text-3)', marginBottom: '0.25rem' }}>Installed</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                <GitCommit size={13} style={{ color: col('green') }} />
                <span style={{ fontFamily: 'monospace', fontSize: '0.82rem', color: 'var(--text-1)' }}>
                  {localShort || '—'}
                </span>
                <span style={{ fontSize: '0.75rem', color: 'var(--text-3)' }}>{localDateF}</span>
              </div>
              <div style={{ fontSize: '0.72rem', color: 'var(--text-3)', marginTop: '0.2rem' }}>
                {localInfo.nzBuild ? `NZ Build ${localInfo.nzBuild}` : `v${localInfo.version}`}
              </div>
            </div>

            {/* Latest on GitHub */}
            <div>
              <div style={{ fontSize: '0.65rem', textTransform: 'uppercase', letterSpacing: '0.08em',
                color: 'var(--text-3)', marginBottom: '0.25rem' }}>Latest NZ commit</div>
              {remoteInfo ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                  <GitCommit size={13} style={{ color: hasUpdate ? col('amber') : col('green') }} />
                  <span style={{ fontFamily: 'monospace', fontSize: '0.82rem', color: 'var(--text-1)' }}>
                    {remShort || '—'}
                  </span>
                </div>
              ) : (
                <span style={{ fontSize: '0.8rem', color: 'var(--text-3)' }}>Not available</span>
              )}
            </div>

            {/* Status badge */}
            <div style={{ gridColumn: '1 / -1', marginTop: '0.25rem' }}>
              {upToDate && (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem',
                  fontSize: '0.78rem', color: col('green') }}>
                  <CheckCircle size={13} /> Up to date
                </span>
              )}
              {hasUpdate && (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem',
                  fontSize: '0.78rem', color: col('amber') }}>
                  <RefreshCw size={13} /> Update available ({localShort} → {remShort})
                </span>
              )}
              {!remoteInfo && localInfo?.remoteError && (
                <span style={{ fontSize: '0.78rem', color: 'var(--text-3)' }}>
                  {localInfo.remoteError}
                </span>
              )}
              {remoteInfo && !canCompare && (
                <span style={{ fontSize: '0.78rem', color: 'var(--text-3)' }}>
                  Cannot compare — local Git metadata unavailable
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      {/* ── Action buttons ──────────────────────────────────────────── */}
      {status === 'idle' && !loading && (
        <div style={{ display: 'flex', gap: '0.75rem', marginBottom: '1.25rem' }}>
          {updateEnv.supported && hasUpdate && !localInfo?.updating && <button className="pm-btn pm-btn-primary" onClick={startUpdate}
            style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
            <RefreshCw size={14} />
            Update Now
          </button>}
          <button className="pm-btn" onClick={fetchInfo}
            style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.8rem' }}>
            <RefreshCw size={12} /> Refresh
          </button>
        </div>
      )}

      {!loading && localInfo && !updateEnv.supported && (
        <div style={{
          background: 'color-mix(in srgb, var(--accent-amber) 10%, transparent)',
          border: '1px solid color-mix(in srgb, var(--accent-amber) 30%, transparent)',
          borderRadius: '0.6rem',
          padding: '0.9rem 1rem',
          marginBottom: '1.25rem',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem',
            fontSize: '0.82rem', color: col('amber'), marginBottom: '0.45rem' }}>
            <AlertCircle size={14} />
            Web update is not enabled for this installation
          </div>
          <div style={{ fontSize: '0.78rem', color: 'var(--text-2)', lineHeight: 1.6 }}>
            {updateEnv.reason}
          </div>
          {updateEnv.mode === 'host' && <div style={{ marginTop: '0.65rem', fontSize: '0.78rem' }}><a href="https://github.com/danielhickling/NZPagerMonitor/blob/main/docs/alnz/UPGRADE_010.md" target="_blank" rel="noopener noreferrer">NZ Git migration and access setup</a></div>}
          {Array.isArray(updateEnv.commands) && updateEnv.commands.length > 0 && (
            <div style={{ marginTop: '0.7rem' }}>
              <div style={{ fontSize: '0.72rem', color: 'var(--text-3)', marginBottom: '0.35rem' }}>
                Update this deployment on the Docker host with:
              </div>
              <div style={{
                background: 'var(--bg-0)',
                border: '1px solid var(--border)',
                borderRadius: '0.45rem',
                padding: '0.55rem 0.7rem',
                fontFamily: 'monospace',
                fontSize: '0.74rem',
                color: 'var(--text-1)',
                display: 'grid',
                gap: '0.25rem',
              }}>
                {updateEnv.commands.map((cmd, i) => <div key={i}>{cmd}</div>)}
              </div>
            </div>
          )}
        </div>
      )}

      {status === 'running' && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem',
          marginBottom: '1rem', fontSize: '0.82rem', color: col('blue') }}>
          <Loader size={14} style={{ animation: 'spin 1s linear infinite' }} />
          Update in progress — do not close this page…
        </div>
      )}

      {status === 'restarting' && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem',
          marginBottom: '1rem', fontSize: '0.82rem', color: col('amber') }}>
          <Loader size={14} style={{ animation: 'spin 1s linear infinite' }} />
          Service restarting — page will reload automatically…
        </div>
      )}

      {status === 'error' && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem',
          marginBottom: '1rem', fontSize: '0.82rem', color: col('red') }}>
          <AlertCircle size={14} />
          Update failed — see log below.
          <button className="pm-btn" onClick={() => { setStatus('idle'); setLogLines([]); fetchInfo(); }}
            style={{ marginLeft: '0.5rem', fontSize: '0.75rem' }}>Try Again</button>
        </div>
      )}

      {/* ── Live log output ─────────────────────────────────────────── */}
      {logLines.length > 0 && (
        <div ref={scrollRef} style={{
          background: 'var(--bg-0)', border: '1px solid var(--border)',
          borderRadius: '0.5rem', padding: '0.6rem 0.75rem',
          maxHeight: '420px', overflowY: 'auto', fontFamily: 'monospace', fontSize: '0.72rem',
        }}>
          {logLines.map((l, i) => (
            <div key={i} style={{
              color: l.err ? col('red') : 'var(--text-1)',
              padding: '0.05rem 0', lineHeight: 1.5,
              borderBottom: '1px solid color-mix(in srgb, var(--border) 30%, transparent)',
            }}>
              {l.text}
            </div>
          ))}
        </div>
      )}

      <style>{`
        @keyframes spin { to { transform: rotate(360deg); } }
      `}</style>
      {status === 'idle' && <DependencyInventory />}
    </div>
  );
}
