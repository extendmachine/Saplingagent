import React, {useEffect, useRef, useState} from 'react';
import {ErrorNotice, setupError, type Language, type Translation} from './localization';
import {blankProfile, changeProfileEngine, type Profile} from './profile-draft';

type Account = {
  id: string;
  label: string;
  engine: 'codex' | 'claude' | 'opencode' | 'grok';
  kind: 'api' | 'chatgpt' | 'grok-account';
  model?: string;
  status: 'ready' | 'expired' | 'reconnect';
};
type Summary = {accounts: Account[]; defaultId: string | null; discovery: {codex: boolean; grok: boolean; claude: boolean}};
type Login = {phase: string; authUrl?: string; code?: string};
type Request = (route: string, body?: unknown) => Promise<unknown>;
const engines = {codex: 'Codex', claude: 'Claude Agent', opencode: 'OpenCode', grok: 'Grok Build'};
const pendingLogin = (login: Login) => ['starting', 'pending', 'completing'].includes(login.phase);

export function SharedAI({request, language, t, disabled, projectOverride, onDefault, onActivity, onInherit}: {
  request: Request;
  language: Language;
  t: Translation;
  disabled: boolean;
  projectOverride: boolean;
  onDefault: (id: string | null) => void;
  onActivity: (value: boolean) => void;
  onInherit: () => Promise<void>;
}) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [login, setLogin] = useState<Login>({phase: 'idle'});
  const [draft, setDraft] = useState<Profile>(blankProfile);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const locked = useRef(false);
  const loginEpoch = useRef(0);
  const pending = pendingLogin(login);
  const defaultAccount = summary?.accounts.find(account => account.id === summary.defaultId && account.status === 'ready');
  const saveSummary = (value: Summary) => {
    setSummary(value);
    onDefault(value.accounts.find(account => account.id === value.defaultId && account.status === 'ready')?.id ?? null);
  };
  const refresh = async () => {
    const [accounts, status] = await Promise.all([request('shared-ai'), request('shared-ai/login')]);
    saveSummary(accounts as Summary);
    setLogin((status as {login: Login}).login);
  };
  async function action(work: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError(null);
    onActivity(true);
    try { await work(); }
    catch (issue) { setError(issue); }
    finally { locked.current = false; setBusy(false); }
  }
  useEffect(() => {
    void action(refresh);
    return () => { loginEpoch.current++; onActivity(false); };
  }, []);
  useEffect(() => { onActivity(busy || pending); }, [busy, pending, onActivity]);
  useEffect(() => {
    if (!pending) return;
    let alive = true;
    let polling = false;
    const timer = setInterval(async () => {
      if (polling) return;
      polling = true;
      const epoch = loginEpoch.current;
      try {
        const {login: next} = await request('shared-ai/login') as {login: Login};
        if (!alive || epoch !== loginEpoch.current) return;
        if (next.phase === 'completed') {
          const accounts = await request('shared-ai') as Summary;
          if (!alive || epoch !== loginEpoch.current) return;
          saveSummary(accounts);
        }
        setError(null);
        setLogin(next);
      } catch (issue) { if (alive && epoch === loginEpoch.current) setError(issue); }
      finally { polling = false; }
    }, 1200);
    return () => { alive = false; clearInterval(timer); };
  }, [pending]);
  const update = <K extends keyof Profile>(field: K, value: Profile[K]) => setDraft(previous => ({...previous, [field]: value}));
  const signIn = (id?: string) => void action(async () => {
    ++loginEpoch.current;
    const {login: next} = await request('shared-ai/login', id ? {id} : {}) as {login: Login};
    setLogin(next);
    if (next.authUrl) window.open(next.authUrl, '_blank', 'noopener,noreferrer');
  });
  const cancel = () => void action(async () => {
    ++loginEpoch.current;
    const result = await request('shared-ai/login/cancel', {}) as {login: Login};
    setLogin(result.login);
  });
  const inactive = disabled || busy;
  return <div className="account-pane shared-ai">
    <h2>{t('setup.shared.title')}</h2>
    <p>{t('setup.shared.intro')}</p>
    <ErrorNotice issue={error} language={language}/>
    <div className="buttons">
      <button type="button" className="quiet" disabled={inactive || pending} onClick={() => void action(async () => saveSummary(await request('shared-ai/discover', {}) as Summary))}>{t('setup.shared.discover')}</button>
      <button type="button" disabled={inactive || pending} onClick={() => signIn()}>{t('setup.shared.sign-in')}</button>
      <button type="button" className="quiet" disabled={inactive || pending} onClick={() => void action(refresh)}>{t('setup.refresh.status')}</button>
    </div>
    {summary?.discovery.codex && <p className="hint">{t('setup.shared.codex-found')}</p>}
    {summary && !summary.accounts.length && !busy && <p className="hint">{t('setup.shared.empty')}</p>}
    {summary?.accounts.map(account => <div key={account.id} className={'scheme ' + (account.id === summary.defaultId ? 'selected' : '')}>
      <div className="scheme-title"><strong>{account.label}</strong><span>{engines[account.engine]}{account.model ? ' · ' + account.model : ''} · {t('setup.shared.status.' + account.status)}</span></div>
      <div className="scheme-actions">
        {account.id === summary.defaultId
          ? <span className="badge">{t('setup.shared.machine-default')}</span>
          : <button type="button" className="quiet small" disabled={inactive || pending || account.status !== 'ready'} onClick={() => void action(async () => saveSummary(await request('shared-ai/default', {id: account.id}) as Summary))}>{t('setup.shared.set-default')}</button>}
        {account.kind === 'chatgpt' && account.status !== 'ready' && <button type="button" className="quiet small" disabled={inactive || pending} onClick={() => signIn(account.id)}>{t('setup.shared.reconnect')}</button>}
      </div>
    </div>)}
    {defaultAccount && <p className="hint" role="status">{t(projectOverride ? 'setup.shared.project-override' : 'setup.shared.inherited')}</p>}
    {defaultAccount && projectOverride && <button type="button" className="quiet" disabled={inactive || pending} onClick={() => void action(onInherit)}>{t('setup.shared.use-here')}</button>}
    {pending && <div className="login-box" aria-live="polite">
      <p>{t('setup.complete.sign.in.in.the.official.browser')}</p>
      {login.authUrl && <a className="link-button" href={login.authUrl} target="_blank" rel="noopener noreferrer">{t('setup.open.sign.in.page')}</a>}
      <button type="button" className="quiet" disabled={inactive} onClick={cancel}>{t('setup.cancel.sign.in')}</button>
    </div>}
    {login.phase === 'completed' && <p className="message success" role="status">{t('setup.shared.signed-in')}</p>}
    {login.phase === 'failed' && <ErrorNotice issue={Object.assign(setupError('setup.shared.login-failed'), {code: login.code})} language={language}/>}
    <details className="shared-api">
      <summary>{t('setup.shared.add-api')}</summary>
      <form onSubmit={event => {
        event.preventDefault();
        if (inactive || pending || !key.trim()) return;
        void action(async () => {
          saveSummary(await request('shared-ai/api', {
            label: draft.label, engine: draft.engine, protocol: draft.protocol, baseUrl: draft.baseUrl, model: draft.model, apiKey: key,
          }) as Summary);
          setKey('');
          setDraft(blankProfile());
        });
      }}>
        <div className="two">
          <label>{t('setup.shared.connection-name')}<input value={draft.label} maxLength={80} required onChange={event => update('label', event.target.value)}/></label>
          <label>{t('setup.shared.engine')}<select value={draft.engine} onChange={event => {
            const engine = event.target.value as Profile['engine'];
            setDraft(previous => changeProfileEngine(previous, engine));
            setKey('');
          }}>{(['codex', 'claude', 'opencode'] as const).map(engine => <option key={engine} value={engine}>{engines[engine]}</option>)}</select></label>
        </div>
        {draft.engine === 'opencode' && <label>{t('setup.api.protocol')}<select value={draft.protocol} onChange={event => {update('protocol', event.target.value as Profile['protocol']); setKey('');}}>
          <option value="chat">Chat Completions</option><option value="responses">Responses</option><option value="anthropic">Anthropic Messages</option>
        </select></label>}
        <label>{t('setup.api.base.url')}<input type="url" value={draft.baseUrl} required onChange={event => {
          update('baseUrl', event.target.value);
          setKey('');
        }}/></label>
        <label>{t('setup.model.id')}<input value={draft.model} maxLength={240} required onChange={event => update('model', event.target.value)}/></label>
        <label>{t('setup.api.key')}<input type="password" autoComplete="off" value={key} maxLength={8192} required onChange={event => setKey(event.target.value)}/></label>
        <button type="submit" disabled={inactive || pending}>{t('setup.shared.save-api')}</button>
      </form>
    </details>
  </div>;
}
