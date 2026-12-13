import React, { useState, useEffect } from 'react';
import { useAppStore } from '../../data/store';
import { THEME_CLASSES, getStatusBadgeClasses } from '../../theme/tokens';
import {
  getFirebaseConfig,
  isFirebaseConfigured,
  saveCustomFirebaseConfig,
  clearCustomFirebaseConfig
} from '../../firebase/config';
import {
  testFirestoreConnection,
  FirestoreConnectionTestResult
} from '../../firebase/firestoreService';
import {
  Database,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Layers,
  Sparkles,
  ExternalLink,
  Copy,
  Check,
  Activity,
  Wifi,
  WifiOff
} from 'lucide-react';

interface FirebaseConfigModalProps {
  onClose: () => void;
}

export const FirebaseConfigModal: React.FC<FirebaseConfigModalProps> = ({ onClose }) => {
  const {
    firebaseStatus,
    isSeeding,
    lastSyncedAt,
    seedFirestore,
    syncFromFirestore
  } = useAppStore();

  const currentConfig = getFirebaseConfig();
  const [apiKey, setApiKey] = useState(currentConfig.apiKey || '');
  const [authDomain, setAuthDomain] = useState(currentConfig.authDomain || '');
  const [projectId, setProjectId] = useState(currentConfig.projectId || '');
  const [databaseId, setDatabaseId] = useState(currentConfig.databaseId || 'goroute-sfa-dms');
  const [storageBucket, setStorageBucket] = useState(currentConfig.storageBucket || '');
  const [messagingSenderId, setMessagingSenderId] = useState(currentConfig.messagingSenderId || '');
  const [appId, setAppId] = useState(currentConfig.appId || '');

  const [pasteJson, setPasteJson] = useState('');
  const [saveMessage, setSaveMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const [copiedEnv, setCopiedEnv] = useState(false);

  const [isTestingConn, setIsTestingConn] = useState(false);
  const [testResult, setTestResult] = useState<FirestoreConnectionTestResult | null>(null);
  const [seedStep, setSeedStep] = useState<string>('');
  const [seedProgressPercent, setSeedProgressPercent] = useState<number>(0);
  const [copiedRules, setCopiedRules] = useState(false);

  const runDiagnostics = async () => {
    setIsTestingConn(true);
    try {
      const result = await testFirestoreConnection();
      setTestResult(result);
    } catch (e: any) {
      setTestResult({
        success: false,
        message: e?.message || 'Connection test failed',
        projectId: projectId || 'unknown',
        databaseId: databaseId || '(default)',
        latencyMs: 0,
        readStatus: 'FAILED',
        writeStatus: 'FAILED',
        tenantsCount: 0,
        collectionsFound: [],
        error: e?.message,
      });
    } finally {
      setIsTestingConn(false);
    }
  };

  const handleManualSeed = async () => {
    setSeedStep('Starting FMCG distribution dataset seed...');
    setSeedProgressPercent(5);
    setSaveMessage(null);

    const res = await seedFirestore(true, (step, current, total) => {
      setSeedStep(step);
      setSeedProgressPercent(Math.round((current / total) * 100));
    });

    setSeedStep('');
    setSeedProgressPercent(0);
    setSaveMessage({
      text: res.message,
      type: res.success ? 'success' : 'error',
    });
    runDiagnostics();
  };

  const copyRulesToClipboard = () => {
    const rules = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /{document=**} {
      allow read, write: if true;
    }
  }
}`;
    navigator.clipboard.writeText(rules);
    setCopiedRules(true);
    setTimeout(() => setCopiedRules(false), 2500);
  };

  useEffect(() => {
    runDiagnostics();
  }, []);

  const handleSaveConfig = (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId.trim()) {
      setSaveMessage({ text: 'Project ID is required', type: 'error' });
      return;
    }

    const success = saveCustomFirebaseConfig({
      apiKey: apiKey.trim(),
      authDomain: authDomain.trim() || `${projectId.trim()}.firebaseapp.com`,
      projectId: projectId.trim(),
      databaseId: databaseId.trim() || 'goroute-sfa-dms',
      storageBucket: storageBucket.trim() || `${projectId.trim()}.appspot.com`,
      messagingSenderId: messagingSenderId.trim(),
      appId: appId.trim(),
    });

    if (success) {
      setSaveMessage({ text: `Firebase configuration saved for database "${databaseId.trim() || 'goroute-sfa-dms'}"! Testing connection...`, type: 'success' });
      setTimeout(() => {
        syncFromFirestore();
        runDiagnostics();
      }, 500);
    } else {
      setSaveMessage({ text: 'Failed to save configuration', type: 'error' });
    }
  };

  const handlePasteJson = () => {
    try {
      let clean = pasteJson.trim();
      if (clean.startsWith('const firebaseConfig =')) {
        clean = clean.replace('const firebaseConfig =', '').replace(/;$/, '').trim();
      }
      clean = clean.replace(/(['"])?([a-zA-Z0-9_]+)(['"])?:/g, '"$2": ');
      const parsed = JSON.parse(clean);

      if (parsed.apiKey) setApiKey(parsed.apiKey);
      if (parsed.authDomain) setAuthDomain(parsed.authDomain);
      if (parsed.projectId) setProjectId(parsed.projectId);
      if (parsed.databaseId) setDatabaseId(parsed.databaseId);
      if (parsed.storageBucket) setStorageBucket(parsed.storageBucket);
      if (parsed.messagingSenderId) setMessagingSenderId(parsed.messagingSenderId);
      if (parsed.appId) setAppId(parsed.appId);

      setSaveMessage({ text: 'Firebase config parsed successfully! Click "Save & Connect Firestore".', type: 'success' });
    } catch {
      setSaveMessage({ text: 'Invalid JSON format. Please check your Firebase config snippet.', type: 'error' });
    }
  };

  const handleResetToEnv = () => {
    clearCustomFirebaseConfig();
    const envConf = getFirebaseConfig();
    setApiKey(envConf.apiKey || '');
    setAuthDomain(envConf.authDomain || '');
    setProjectId(envConf.projectId || '');
    setDatabaseId(envConf.databaseId || 'goroute-sfa-dms');
    setStorageBucket(envConf.storageBucket || '');
    setMessagingSenderId(envConf.messagingSenderId || '');
    setAppId(envConf.appId || '');
    setSaveMessage({ text: 'Reset to .env environment variables.', type: 'success' });
    syncFromFirestore();
  };

  const envSnippet = `VITE_FIREBASE_API_KEY="${apiKey || 'your-api-key'}"
VITE_FIREBASE_AUTH_DOMAIN="${authDomain || (projectId ? `${projectId}.firebaseapp.com` : 'your-project.firebaseapp.com')}"
VITE_FIREBASE_PROJECT_ID="${projectId || 'your-project-id'}"
VITE_FIREBASE_DATABASE_ID="${databaseId || 'goroute-sfa-dms'}"
VITE_FIREBASE_STORAGE_BUCKET="${storageBucket || (projectId ? `${projectId}.appspot.com` : 'your-project.appspot.com')}"
VITE_FIREBASE_MESSAGING_SENDER_ID="${messagingSenderId || 'your-sender-id'}"
VITE_FIREBASE_APP_ID="${appId || 'your-app-id'}"`;

  const copyToClipboard = () => {
    navigator.clipboard.writeText(envSnippet);
    setCopiedEnv(true);
    setTimeout(() => setCopiedEnv(false), 2000);
  };

  const configured = isFirebaseConfigured();

  return (
    <div className="fixed inset-0 z-50 bg-[rgba(9,11,14,0.55)] backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div className="modal-panel rounded-2xl w-full max-w-2xl text-fg overflow-hidden my-8">
        {/* Header */}
        <div className="px-6 py-4 border-b border-border flex items-center justify-between bg-muted">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-warning-subtle border border-warning-border flex items-center justify-center text-warning-fg">
              <Database size={20} />
            </div>
            <div>
              <h2 className="text-base font-bold text-fg-emphasized flex items-center gap-2 flex-wrap">
                Cloud Firestore Database Setup
                <span
                  className={
                    configured
                      ? firebaseStatus === 'CONNECTED'
                        ? getStatusBadgeClasses('ACTIVE')
                        : getStatusBadgeClasses('PENDING')
                      : getStatusBadgeClasses('DRAFT')
                  }
                >
                  {configured ? (firebaseStatus === 'CONNECTED' ? 'Connected' : firebaseStatus) : 'Standby / Local Mode'}
                </span>
              </h2>
              <p className="text-xs text-fg-muted">
                Connect your Firestore database for persistent enterprise multi-tenant distribution data.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-fg-muted hover:text-fg p-1.5 rounded-lg hover:bg-surface text-base font-bold cursor-pointer"
          >
            ✕
          </button>
        </div>

        <div className="p-6 space-y-5 max-h-[75vh] overflow-y-auto">
          {/* Live Connectivity Diagnostic Card */}
          <div className="bg-muted border border-border rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Activity size={16} className={testResult?.success ? 'text-success-fg' : 'text-warning-fg'} />
                <span className="text-xs font-bold text-fg-emphasized">Live Firestore Connectivity Check</span>
              </div>
              <button
                type="button"
                onClick={runDiagnostics}
                disabled={isTestingConn}
                className={THEME_CLASSES.buttonSecondary}
              >
                <RefreshCw size={12} className={isTestingConn ? 'animate-spin' : ''} />
                <span>{isTestingConn ? 'Pinging Firestore...' : 'Test Connection'}</span>
              </button>
            </div>

            {testResult && (
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-1">
                <div className="bg-surface border border-border p-2.5 rounded-lg text-center">
                  <div className="text-[10px] text-fg-muted font-medium">Status</div>
                  <div className={`text-xs font-bold mt-0.5 flex items-center justify-center gap-1 ${testResult.success ? 'text-success-fg' : 'text-destructive-fg'}`}>
                    {testResult.success ? <Wifi size={12} /> : <WifiOff size={12} />}
                    {testResult.success ? 'Connected' : 'Failed'}
                  </div>
                </div>

                <div className="bg-surface border border-border p-2.5 rounded-lg text-center">
                  <div className="text-[10px] text-fg-muted font-medium">Latency</div>
                  <div className="text-xs font-bold text-fg-emphasized mt-0.5 font-mono tabular-nums">
                    {testResult.latencyMs > 0 ? `${testResult.latencyMs} ms` : 'N/A'}
                  </div>
                </div>

                <div className="bg-surface border border-border p-2.5 rounded-lg text-center">
                  <div className="text-[10px] text-fg-muted font-medium">Write / Read</div>
                  <div className="text-xs font-bold text-success-fg mt-0.5">
                    {testResult.writeStatus === 'SUCCESS' && testResult.readStatus === 'SUCCESS' ? 'Verified OK' : `${testResult.writeStatus}/${testResult.readStatus}`}
                  </div>
                </div>

                <div className="bg-surface border border-border p-2.5 rounded-lg text-center">
                  <div className="text-[10px] text-fg-muted font-medium">Database ID</div>
                  <div className="text-xs font-bold text-warning-fg mt-0.5 truncate font-mono" title={testResult.databaseId}>
                    {testResult.databaseId || 'goroute-sfa-dms'}
                  </div>
                </div>

                <div className="bg-surface border border-border p-2.5 rounded-lg text-center">
                  <div className="text-[10px] text-fg-muted font-medium">Project ID</div>
                  <div className="text-xs font-semibold text-info-fg mt-0.5 truncate font-mono" title={testResult.projectId}>
                    {testResult.projectId}
                  </div>
                </div>
              </div>
            )}

            {testResult && (
              <div className={`p-2.5 rounded-lg text-xs border ${
                testResult.success
                  ? 'bg-success-subtle border-success-border text-success-fg'
                  : 'bg-destructive-subtle border-destructive-border text-destructive-fg'
              }`}>
                {testResult.message}
              </div>
            )}
          </div>

          {/* Status & Quick Seeding Bar */}
          <div className="bg-muted border border-border rounded-xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="text-xs font-semibold text-fg-emphasized flex items-center gap-2">
                  <Layers size={14} className="text-brand-fg" />
                  Firestore Collections &amp; Seed Status
                </div>
                <p className="text-[11px] text-fg-muted">
                  {lastSyncedAt
                    ? `Last synced: ${new Date(lastSyncedAt).toLocaleTimeString()}`
                    : 'Seeds 12 enterprise collections (Tenants, SKUs, Retailers, Invoices, Stock Ledger).'}
                </p>
              </div>

              <div className="flex items-center gap-2 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => syncFromFirestore()}
                  disabled={isSeeding}
                  className={`${THEME_CLASSES.buttonSecondary} flex-1 sm:flex-initial`}
                  title="Refresh collections from Firestore"
                >
                  <RefreshCw size={13} className={isSeeding ? 'animate-spin' : ''} />
                  <span>Pull from DB</span>
                </button>

                <button
                  type="button"
                  onClick={handleManualSeed}
                  disabled={isSeeding}
                  className={`${THEME_CLASSES.buttonPrimary} flex-1 sm:flex-initial`}
                  title="Seed Firestore database with default FMCG enterprise dataset"
                >
                  <Sparkles size={13} />
                  <span>{isSeeding ? 'Seeding Database...' : 'Seed Static Data'}</span>
                </button>
              </div>
            </div>

            {isSeeding && (
              <div className="space-y-1.5 pt-2 border-t border-border">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-warning-fg font-medium">{seedStep || 'Writing records...'}</span>
                  <span className="text-fg-muted font-mono tabular-nums">{seedProgressPercent}%</span>
                </div>
                <div className="w-full bg-surface border border-border rounded-full h-1.5 overflow-hidden">
                  <div
                    className="bg-brand-solid h-full transition-all duration-300 rounded-full"
                    style={{ width: `${seedProgressPercent}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Permission Denied Quick Fix Helper */}
          {(firebaseStatus === 'PERMISSION_DENIED' || (testResult && !testResult.success && testResult.message.includes('PERMISSION DENIED'))) && (
            <div className="bg-warning-subtle border border-warning-border rounded-xl p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 text-warning-fg font-bold text-xs">
                  <AlertTriangle size={16} className="shrink-0" />
                  <span>Action Required: Enable Security Rules for Database "{databaseId || 'goroute-sfa-dms'}"</span>
                </div>
                <a
                  href={`https://console.firebase.google.com/project/${projectId || 'you-can-touch-me-8919838-dba1d'}/firestore/databases/${databaseId || 'goroute-sfa-dms'}/rules`}
                  target="_blank"
                  rel="noreferrer"
                  className={THEME_CLASSES.buttonPrimary}
                >
                  <span>Open Rules in Console</span>
                  <ExternalLink size={11} />
                </a>
              </div>

              <p className="text-[11px] text-fg leading-relaxed">
                In Firebase, <b>each named database instance</b> (<code className="bg-surface border border-border px-1 py-0.5 rounded font-mono">{databaseId || 'goroute-sfa-dms'}</code>) has its own independent Security Rules tab. Newly created databases block client reads and writes until published.
              </p>

              <div className="bg-surface border border-border rounded-lg p-3 space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-fg font-medium">Copy &amp; Publish this rule in Firebase Console:</span>
                  <button
                    type="button"
                    onClick={copyRulesToClipboard}
                    className={THEME_CLASSES.buttonSecondary}
                  >
                    {copiedRules ? <Check size={12} className="text-success-fg" /> : <Copy size={12} />}
                    <span>{copiedRules ? 'Copied!' : 'Copy Rule'}</span>
                  </button>
                </div>
                <pre className="text-[11px] font-mono text-success-fg bg-muted p-2.5 rounded border border-border overflow-x-auto">
{`rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /{document=**} {
      allow read, write: if true;
    }
  }
}`}
                </pre>
              </div>

              <div className="flex items-center justify-between pt-1 text-[11px] text-fg-muted">
                <span>Once published in Firebase Console, click:</span>
                <button
                  type="button"
                  onClick={() => {
                    runDiagnostics();
                    syncFromFirestore();
                  }}
                  className={THEME_CLASSES.buttonPrimary}
                >
                  Retry Connection &amp; Sync
                </button>
              </div>
            </div>
          )}

          {/* Setup Checklist */}
          <div className="bg-info-muted border border-info-border rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-info-fg flex items-center gap-1.5">
                <CheckCircle2 size={14} />
                Firestore Setup &amp; Seeding Checklist
              </span>
              <a
                href={`https://console.firebase.google.com/project/${projectId || 'you-can-touch-me-8919838-dba1d'}/firestore/databases/${databaseId || 'goroute-sfa-dms'}/rules`}
                target="_blank"
                rel="noreferrer"
                className="text-[11px] font-semibold text-brand-fg hover:underline flex items-center gap-1"
              >
                <span>Open Firebase Console Rules</span>
                <ExternalLink size={11} />
              </a>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
              <div className="bg-surface border border-border p-2.5 rounded-lg space-y-1">
                <div className="font-semibold text-fg-emphasized flex items-center gap-1.5">
                  <span className="w-4 h-4 rounded-full bg-brand-solid text-white flex items-center justify-center text-[10px]">1</span>
                  Create Database
                </div>
                <p className="text-[11px] text-fg-muted">
                  In Firebase Console &gt; <b>Firestore Database</b>, ensure the database is initialized.
                </p>
              </div>

              <div className="bg-surface border border-border p-2.5 rounded-lg space-y-1.5">
                <div className="font-semibold text-fg-emphasized flex items-center justify-between">
                  <span className="flex items-center gap-1.5">
                    <span className="w-4 h-4 rounded-full bg-brand-solid text-white flex items-center justify-center text-[10px]">2</span>
                    Enable Rules
                  </span>
                  <button
                    type="button"
                    onClick={copyRulesToClipboard}
                    className="text-[10px] text-warning-fg flex items-center gap-1 bg-warning-subtle border border-warning-border px-1.5 py-0.5 rounded cursor-pointer"
                  >
                    {copiedRules ? <Check size={10} /> : <Copy size={10} />}
                    <span>{copiedRules ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
                <p className="text-[11px] text-fg-muted">
                  Under the <b>Rules</b> tab, allow read/write permissions for testing mode.
                </p>
              </div>

              <div className="bg-surface border border-border p-2.5 rounded-lg space-y-1">
                <div className="font-semibold text-fg-emphasized flex items-center gap-1.5">
                  <span className="w-4 h-4 rounded-full bg-brand-solid text-white flex items-center justify-center text-[10px]">3</span>
                  Seed Dataset
                </div>
                <p className="text-[11px] text-fg-muted">
                  Click <b>&quot;Seed Static Data&quot;</b> above to write all 12 FMCG collections to your cloud project.
                </p>
              </div>
            </div>
          </div>

          {saveMessage && (
            <div
              className={`p-3 rounded-lg text-xs flex items-center gap-2 border ${
                saveMessage.type === 'success'
                  ? 'bg-success-subtle border-success-border text-success-fg'
                  : 'bg-destructive-subtle border-destructive-border text-destructive-fg'
              }`}
            >
              {saveMessage.type === 'success' ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />}
              <span>{saveMessage.text}</span>
            </div>
          )}

          {/* Quick Paste Firebase Web Config */}
          <div className="space-y-2">
            <label className="text-xs font-semibold text-fg flex items-center justify-between">
              <span>Quick Paste Firebase Web Config (JSON or JS snippet):</span>
            </label>
            <div className="flex gap-2">
              <textarea
                value={pasteJson}
                onChange={(e) => setPasteJson(e.target.value)}
                placeholder='const firebaseConfig = { apiKey: "...", projectId: "...", ... };'
                rows={2}
                className={`${THEME_CLASSES.input} flex-1 font-mono`}
              />
              <button
                type="button"
                onClick={handlePasteJson}
                className={`${THEME_CLASSES.buttonPrimary} self-start`}
              >
                Fill Fields
              </button>
            </div>
          </div>

          {/* Manual Form Configuration */}
          <form onSubmit={handleSaveConfig} className="space-y-4">
            <div className="text-xs font-bold text-fg-muted uppercase tracking-wider border-b border-border pb-1">
              Firebase Project Credentials
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-fg-muted mb-1 font-medium">Project ID *</label>
                <input
                  type="text"
                  value={projectId}
                  onChange={(e) => setProjectId(e.target.value)}
                  placeholder="e.g. you-can-touch-me-8919838-dba1d"
                  required
                  className={`${THEME_CLASSES.input} w-full font-mono`}
                />
              </div>

              <div>
                <label className="block text-warning-fg mb-1 font-medium flex items-center justify-between">
                  <span>Firestore Database ID *</span>
                  <span className="text-[10px] font-normal">Named Database</span>
                </label>
                <input
                  type="text"
                  value={databaseId}
                  onChange={(e) => setDatabaseId(e.target.value)}
                  placeholder="e.g. goroute-sfa-dms or (default)"
                  required
                  className={`${THEME_CLASSES.input} w-full font-mono border-warning-border`}
                />
              </div>

              <div>
                <label className="block text-fg-muted mb-1 font-medium">API Key</label>
                <input
                  type="text"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="AIzaSy..."
                  className={`${THEME_CLASSES.input} w-full font-mono`}
                />
              </div>

              <div>
                <label className="block text-fg-muted mb-1 font-medium">Auth Domain</label>
                <input
                  type="text"
                  value={authDomain}
                  onChange={(e) => setAuthDomain(e.target.value)}
                  placeholder="project-id.firebaseapp.com"
                  className={`${THEME_CLASSES.input} w-full font-mono`}
                />
              </div>

              <div>
                <label className="block text-fg-muted mb-1 font-medium">Storage Bucket</label>
                <input
                  type="text"
                  value={storageBucket}
                  onChange={(e) => setStorageBucket(e.target.value)}
                  placeholder="project-id.appspot.com"
                  className={`${THEME_CLASSES.input} w-full font-mono`}
                />
              </div>

              <div>
                <label className="block text-fg-muted mb-1 font-medium">Messaging Sender ID</label>
                <input
                  type="text"
                  value={messagingSenderId}
                  onChange={(e) => setMessagingSenderId(e.target.value)}
                  placeholder="e.g. 1029384756"
                  className={`${THEME_CLASSES.input} w-full font-mono`}
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-fg-muted mb-1 font-medium">App ID</label>
                <input
                  type="text"
                  value={appId}
                  onChange={(e) => setAppId(e.target.value)}
                  placeholder="1:1029384756:web:abcd1234"
                  className={`${THEME_CLASSES.input} w-full font-mono`}
                />
              </div>
            </div>

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                onClick={handleResetToEnv}
                className="text-xs text-fg-muted hover:text-fg underline cursor-pointer"
              >
                Clear custom in-browser config
              </button>

              <button
                type="submit"
                className={THEME_CLASSES.buttonPrimary}
              >
                Save &amp; Connect Firestore
              </button>
            </div>
          </form>

          {/* Environment Variables Reference */}
          <div className="bg-muted border border-border rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-fg">
                Or configure via your <code className="text-brand-fg font-mono">.env</code> file:
              </span>
              <button
                type="button"
                onClick={copyToClipboard}
                className={THEME_CLASSES.buttonSecondary}
              >
                {copiedEnv ? <Check size={12} className="text-success-fg" /> : <Copy size={12} />}
                <span>{copiedEnv ? 'Copied!' : 'Copy .env snippet'}</span>
              </button>
            </div>
            <pre className="bg-surface p-3 rounded-lg text-[11px] text-fg font-mono overflow-x-auto border border-border leading-relaxed">
              {envSnippet}
            </pre>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-3 border-t border-border bg-muted flex items-center justify-between text-xs text-fg-muted">
          <span>Rules file created at <code className="text-fg font-mono">firestore.rules</code></span>
          <button
            type="button"
            onClick={onClose}
            className={THEME_CLASSES.buttonSecondary}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
