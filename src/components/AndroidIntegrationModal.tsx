import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Smartphone,
  Copy,
  Check,
  Key,
  Shield,
  Layers,
  FileCode,
  GitBranch,
  Database,
  RefreshCw,
  Activity,
  Search,
  X,
  AlertCircle,
  CheckCircle2,
  Link2,
  Bot
} from 'lucide-react';
import { useStore } from '../context/StoreContext';
import { useCenteredCategoryNav } from '../hooks/useCenteredCategoryNav';
import { getClientSessionToken } from '../utils/authSessionToken';
import { CLOSE_ALL_OWNER_TOOLS_EVENT, OwnerToolShell } from './OwnerToolShell';

export const OPEN_ANDROID_INTEGRATION_EVENT = 'np-open-android-integration';

interface AndroidIntegrationModalProps {
  isOpen?: boolean;
  onClose?: () => void;
  initialOpen?: boolean;
}

type IntegrationTab = 'overview' | 'agents' | 'features' | 'pages' | 'workflows' | 'schema' | 'tokens' | 'audit';

export const AndroidIntegrationModal: React.FC<AndroidIntegrationModalProps> = ({
  isOpen: propIsOpen,
  onClose: propOnClose,
  initialOpen = false
}) => {
  const [internalOpen, setInternalOpen] = useState(Boolean(initialOpen));
  const { isOwnerLoggedIn } = useStore();
  const isOpen = (propIsOpen !== undefined ? propIsOpen : internalOpen) && isOwnerLoggedIn;

  const handleClose = useCallback(() => {
    if (propOnClose) propOnClose();
    setInternalOpen(false);
  }, [propOnClose]);

  useEffect(() => {
    const onOpen = () => setInternalOpen(true);
    const onCloseAll = () => setInternalOpen(false);
    window.addEventListener(OPEN_ANDROID_INTEGRATION_EVENT, onOpen);
    window.addEventListener(CLOSE_ALL_OWNER_TOOLS_EVENT, onCloseAll);
    return () => {
      window.removeEventListener(OPEN_ANDROID_INTEGRATION_EVENT, onOpen);
      window.removeEventListener(CLOSE_ALL_OWNER_TOOLS_EVENT, onCloseAll);
    };
  }, []);

  const [activeTab, setActiveTab] = useState<IntegrationTab>('overview');
  const { containerRef: navTabsRef } = useCenteredCategoryNav<HTMLDivElement>({
    activeKey: isOpen ? activeTab : null
  });

  const [manifestData, setManifestData] = useState<any>(null);
  const [completenessData, setCompletenessData] = useState<any>(null);
  const [featuresList, setFeaturesList] = useState<any[]>([]);
  const [pagesList, setPagesList] = useState<any[]>([]);
  const [workflowsList, setWorkflowsList] = useState<any[]>([]);
  const [schemaList, setSchemaList] = useState<any[]>([]);
  const [tokensList, setTokensList] = useState<any[]>([]);
  const [oauthClientsList, setOauthClientsList] = useState<any[]>([]);
  const [auditList, setAuditList] = useState<any[]>([]);
  const [liveData, setLiveData] = useState<any>(null);
  const [autoFeatures, setAutoFeatures] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Token creation & revoke state
  const [newTokenName, setNewTokenName] = useState('Android Production Client');
  const [newTokenRole, setNewTokenRole] = useState<'owner' | 'service'>('service');
  const [newTokenDays, setNewTokenDays] = useState(90);
  const [generatedSecretKey, setGeneratedSecretKey] = useState<string | null>(null);
  const [generatedSecretRole, setGeneratedSecretRole] = useState<'owner' | 'service'>('service');
  const [creatingToken, setCreatingToken] = useState(false);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [confirmDisconnectOAuthId, setConfirmDisconnectOAuthId] = useState<string | null>(null);
  const [tokenError, setTokenError] = useState('');

  const buildAiAgentPrompt = (role: 'owner' | 'service', apiKey?: string | null) => {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://your-shop-domain';
    const keyPlaceholder = apiKey || '<PASTE_YOUR_API_KEY_HERE>';
    if (role === 'owner') {
      return [
        `You are connected to my shop's Owner Hub with full Owner-level access.`,
        `Base URL: ${origin}`,
        `Remote MCP Server URL (Streamable HTTP — preferred, no shell scripts needed): ${origin}/api/v1/mcp`,
        `Authentication Header: X-Integration-Key: ${keyPlaceholder}`,
        `(Or: Authorization: Bearer ${keyPlaceholder})`,
        ``,
        `IMPORTANT: Connect using the native MCP server (${origin}/api/v1/mcp) or OpenAPI tool (${origin}/api/v1/integration/openapi.json) so you call typed tools directly instead of running shell/Python commands.`,
        `If calling REST directly, use POST ${origin}/api/v1/integration/batch to combine multiple actions into a single request.`,
        ``,
        `First step: call tool shop_get_capabilities (or GET ${origin}/api/v1/integration/agent-capabilities) to discover every live endpoint, category ID, sale theme, and festive page decoration theme.`,
        ``,
        `Key capabilities you can operate directly:`,
        `- Overview & Analytics: shop_get_overview, shop_get_sales_analytics`,
        `- Full Owner Hub Settings & Custom Domains: shop_get_settings, shop_update_settings`,
        `- Festive & Category Sales (e.g. Christmas Sale): shop_get_sales_and_decor, shop_activate_sale, shop_stop_sale, shop_update_page_decor`,
        `- Categories & Subcategories: shop_list_categories, shop_create_category, shop_update_category, shop_delete_category, shop_restore_category, shop_reorder_categories`,
        `- Products, Groups & Recycle Bin: shop_list_catalog, shop_manage_group, shop_manage_product, shop_manage_trash`,
        `- Orders & Drivers: shop_list_orders, shop_order_action, shop_list_drivers`,
        `- Customer Messages (Inbox): shop_list_messages, shop_reply_message`,
        `- Promos, Reviews, Problem Reports & Blacklist: shop_manage_promos, shop_manage_feedback, shop_manage_reports, shop_manage_blacklist`,
        `- Multi-Action Batch: shop_batch_actions (POST /api/v1/integration/batch — up to 15 actions in 1 call)`,
        ``,
        `Rules: Always confirm destructive actions (deleting products/categories or blacklisting customers) before executing, and inspect current state before modifying settings.`
      ].join('\n');
    }
    return [
      `You are connected to my shop's Manager API.`,
      `Base URL: ${origin}`,
      `Remote MCP Server URL (Streamable HTTP — preferred): ${origin}/api/v1/mcp`,
      `Authentication Header: X-Integration-Key: ${keyPlaceholder}`,
      `Start by calling shop_get_capabilities (or GET ${origin}/api/v1/integration/agent-capabilities) to see your available order fulfillment, driver, and customer messaging tools.`
    ].join('\n');
  };

  // Filters
  const [featureSearch, setFeatureSearch] = useState('');
  const [selectedHubFilter, setSelectedHubFilter] = useState<string>('all');
  const [auditSearch, setAuditSearch] = useState('');

  const copyToClipboard = (text: string, id: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(id);
    window.setTimeout(() => setCopiedKey((cur) => (cur === id ? null : cur)), 2200);
  };

  const getAuthHeaders = (): Record<string, string> => {
    const token = getClientSessionToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
  };

  const loadData = useCallback(async () => {
    if (!isOpen) return;
    setLoading(true);
    setLoadError('');
    try {
      const headers = getAuthHeaders();
      const [manRes, compRes, liveRes, tokRes] = await Promise.all([
        fetch('/api/v1/integration/manifest', { headers, credentials: 'include' }),
        fetch('/api/v1/integration/completeness', { headers, credentials: 'include' }),
        fetch('/api/v1/integration/live', { headers, credentials: 'include' }),
        fetch('/api/v1/integration/tokens', { headers, credentials: 'include' })
      ]);
      if (liveRes.ok) setLiveData(await liveRes.json());
      if (tokRes.ok) {
        const j = await tokRes.json();
        setTokensList(j.tokens || []);
      }
      if (manRes.ok) {
        const j = await manRes.json();
        setManifestData(j.manifest);
      }
      if (compRes.ok) {
        const j = await compRes.json();
        setCompletenessData(j.report);
      }
      if (!manRes.ok && !compRes.ok) {
        setLoadError('Could not load integration metadata from the server.');
      }
    } catch (e) {
      console.warn('[integration-ui] load failed:', e);
      setLoadError('Network error while loading Android integration status.');
    } finally {
      setLoading(false);
    }
  }, [isOpen]);

  const loadSubTab = useCallback(async (tab: IntegrationTab) => {
    try {
      const headers = getAuthHeaders();
      if (tab === 'features') {
        const r = await fetch('/api/v1/integration/features', { headers, credentials: 'include' });
        if (r.ok) {
          const j = await r.json();
          setFeaturesList(j.features || []);
          setAutoFeatures(j.autoDiscovered || []);
        }
      } else if (tab === 'pages') {
        const r = await fetch('/api/v1/integration/pages', { headers, credentials: 'include' });
        if (r.ok) {
          const j = await r.json();
          setPagesList(j.pages || []);
        }
      } else if (tab === 'workflows') {
        const r = await fetch('/api/v1/integration/workflows', { headers, credentials: 'include' });
        if (r.ok) {
          const j = await r.json();
          setWorkflowsList(j.workflows || []);
        }
      } else if (tab === 'schema') {
        const r = await fetch('/api/v1/integration/schema', { headers, credentials: 'include' });
        if (r.ok) {
          const j = await r.json();
          setSchemaList(j.schemas || []);
          if (j.liveFields) setLiveData((d: any) => ({ ...(d || {}), fields: j.liveFields }));
        }
      } else if (tab === 'agents') {
        const [tokRes, oauthRes, audRes] = await Promise.all([
          fetch('/api/v1/integration/tokens', { headers, credentials: 'include' }),
          fetch('/api/v1/integration/oauth-clients', { headers, credentials: 'include' }),
          fetch('/api/v1/integration/audit', { headers, credentials: 'include' })
        ]);
        if (tokRes.ok) {
          const j = await tokRes.json();
          setTokensList(j.tokens || []);
        }
        if (oauthRes.ok) {
          const j = await oauthRes.json();
          setOauthClientsList(j.clients || []);
        }
        if (audRes.ok) {
          const j = await audRes.json();
          setAuditList(j.logs || []);
        }
      } else if (tab === 'tokens') {
        const r = await fetch('/api/v1/integration/tokens', { headers, credentials: 'include' });
        if (r.ok) {
          const j = await r.json();
          setTokensList(j.tokens || []);
        }
      } else if (tab === 'audit') {
        const r = await fetch('/api/v1/integration/audit', { headers, credentials: 'include' });
        if (r.ok) {
          const j = await r.json();
          setAuditList(j.logs || []);
        }
      }
    } catch (e) {
      console.warn('[integration-ui] subtab load error:', e);
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      void loadData();
    }
  }, [isOpen, loadData]);

  useEffect(() => {
    if (isOpen) {
      void loadSubTab(activeTab);
    }
  }, [isOpen, activeTab, loadSubTab]);

  // Re-reads live integration scan every 30s while open
  useEffect(() => {
    if (!isOpen) return;
    const t = window.setInterval(() => {
      void loadData();
    }, 30000);
    return () => window.clearInterval(t);
  }, [isOpen, loadData]);

  const handleCreateToken = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingToken(true);
    setTokenError('');
    try {
      const r = await fetch('/api/v1/integration/tokens', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders()
        },
        credentials: 'include',
        body: JSON.stringify({ name: newTokenName, role: newTokenRole, expiresInDays: newTokenDays, scope: 'shop' })
      });
      const j = await r.json().catch(() => null);
      if (r.ok && j?.token?.apiKey) {
        setGeneratedSecretKey(j.token.apiKey);
        setGeneratedSecretRole(newTokenRole);
        void loadSubTab('tokens');
      } else {
        setTokenError(j?.error || 'Could not generate API key.');
      }
    } catch {
      setTokenError('Network error while generating API key.');
    } finally {
      setCreatingToken(false);
    }
  };

  const handleRevokeToken = async (id: string) => {
    setTokenError('');
    try {
      const r = await fetch(`/api/v1/integration/tokens/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
        credentials: 'include'
      });
      if (r.ok) {
        setConfirmRevokeId(null);
        void loadSubTab('tokens');
      } else {
        setTokenError('Could not revoke this key.');
      }
    } catch {
      setTokenError('Network error while revoking API key.');
    }
  };

  const filteredFeatures = useMemo(() => {
    const q = featureSearch.trim().toLowerCase();
    return featuresList.filter((f) => {
      const matchesHub = selectedHubFilter === 'all' || f.parentHub === selectedHubFilter;
      const matchesSearch =
        !q ||
        String(f.name || '').toLowerCase().includes(q) ||
        String(f.description || '').toLowerCase().includes(q) ||
        String(f.route || '').toLowerCase().includes(q);
      return matchesHub && matchesSearch;
    });
  }, [featuresList, selectedHubFilter, featureSearch]);

  const filteredAutoFeatures = useMemo(() => {
    const q = featureSearch.trim().toLowerCase();
    return autoFeatures.filter(
      (g: any) =>
        !q ||
        `${g.name} ${(g.routes || []).map((r: any) => r.path).join(' ')}`.toLowerCase().includes(q)
    );
  }, [autoFeatures, featureSearch]);

  const filteredAudits = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return auditList
      .filter(
        (log: any) =>
          !q ||
          String(log.endpoint || '').toLowerCase().includes(q) ||
          String(log.method || '').toLowerCase().includes(q) ||
          String(log.statusCode || '').includes(q) ||
          String(log.authMethod || '').toLowerCase().includes(q)
      )
      .slice(0, 50);
  }, [auditList, auditSearch]);

  if (!isOpen) return null;

  const manifestUrl = `${window.location.origin}/api/v1/integration/manifest`;
  const openApiUrl = `${window.location.origin}/api/v1/openapi.json`;
  const mcpUrl = `${window.location.origin}/api/v1/mcp`;
  const batchUrl = `${window.location.origin}/api/v1/integration/batch`;
  const activeTokens = tokensList.filter((t: any) => !t.revokedAt && (!t.expiresAt || new Date(t.expiresAt).getTime() > Date.now()));
  const activeOAuthClients = oauthClientsList.filter((c: any) => Boolean(c?.active));
  const activeAgentsCount = activeOAuthClients.length + activeTokens.length;
  const activeTokensCount = activeTokens.length;
  const handleDisconnectOAuth = async (id: string) => {
    setTokenError('');
    try {
      const token = getClientSessionToken();
      const headers: Record<string, string> = {};
      if (token) headers['Authorization'] = `Bearer ${token}`;
      const res = await fetch(`/api/v1/integration/oauth-clients/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers,
        credentials: 'include'
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || 'Failed to disconnect OAuth agent.');
      }
      setConfirmDisconnectOAuthId(null);
      await loadSubTab('agents');
    } catch (e: any) {
      setTokenError(e?.message || 'Failed to disconnect OAuth agent.');
    }
  };
  const recentAgentLogs = auditList
    .filter((l: any) => l?.authMethod === 'integration-key' || String(l?.endpoint || '').startsWith('/api/v1/mcp'))
    .slice(0, 8);
  const mcpConfigSnippet = JSON.stringify(
    {
      mcpServers: {
        'shop-owner-hub': {
          url: mcpUrl,
          transport: 'streamable-http',
          headers: {
            'X-Integration-Key': generatedSecretKey || '<PASTE_YOUR_API_KEY_HERE>'
          }
        }
      }
    },
    null,
    2
  );

  const headerActions = (
    <button
      type="button"
      onClick={() => {
        void loadData();
        void loadSubTab(activeTab);
      }}
      title="Refresh integration data"
      aria-label="Refresh integration data"
      className="w-9 h-9 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-600 dark:text-zinc-300 flex items-center justify-center transition-colors cursor-pointer shrink-0"
    >
      <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
    </button>
  );

  const footerNode = (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
      <span className="font-mono tabular-nums truncate">
        {liveData
          ? `Live scan ${new Date(liveData.scannedAt).toLocaleTimeString()} · ${liveData.stats?.routes ?? 0} routes · ${liveData.stats?.components ?? 0} screens`
          : 'Auto-updating native Android discovery contract'}
      </span>
      <button
        type="button"
        onClick={handleClose}
        className="min-h-8 px-3.5 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 text-xs font-semibold cursor-pointer shrink-0"
      >
        Done
      </button>
    </div>
  );

  return (
    <OwnerToolShell
      toolId="android_sync"
      title="Android Sync & API Discovery"
      subtitle={
        <span className="font-mono tabular-nums">
          Auto-updating contract · {manifestData?.apiOperationsCount ?? '…'} endpoints · {manifestData?.featuresCount ?? '…'} features
        </span>
      }
      icon={<Smartphone size={17} />}
      maxWidthClass="max-w-5xl"
      ariaLabel="Android Integration and Website Discovery"
      headerActions={headerActions}
      footer={footerNode}
      bodyClassName="flex-1 min-h-0 flex flex-col overflow-hidden"
      onClose={handleClose}
    >
      {/* Centered Sub-Navigation Tabs */}
      <div
        ref={navTabsRef}
        className="flex items-center gap-1 px-4 sm:px-6 py-2 bg-zinc-50/70 dark:bg-zinc-900/40 border-b border-zinc-200 dark:border-zinc-800 overflow-x-auto select-none shrink-0 text-xs [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {(
          [
            { id: 'overview', label: 'Overview', icon: <Activity size={13} /> },
            { id: 'agents', label: `Agents Connected${activeAgentsCount > 0 ? ` (${activeAgentsCount})` : ''}`, icon: <Bot size={13} /> },
            { id: 'features', label: `Features (${manifestData?.featuresCount ?? '…'})`, icon: <Layers size={13} /> },
            { id: 'pages', label: `Pages (${manifestData?.pagesCount ?? '…'})`, icon: <FileCode size={13} /> },
            { id: 'workflows', label: `Workflows (${manifestData?.workflowsCount ?? '…'})`, icon: <GitBranch size={13} /> },
            { id: 'schema', label: 'Schema', icon: <Database size={13} /> },
            { id: 'tokens', label: 'API Keys', icon: <Key size={13} /> },
            { id: 'audit', label: 'Audit Logs', icon: <Shield size={13} /> }
          ] as const
        ).map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              data-cat-active={active ? 'true' : undefined}
              onClick={() => setActiveTab(tab.id)}
              className={`shrink-0 min-h-8 inline-flex items-center gap-1.5 px-3 py-1 rounded-lg font-semibold whitespace-nowrap transition-colors cursor-pointer tabular-nums ${
                active
                  ? 'bg-emerald-600 text-white shadow-2xs'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-200/60 dark:hover:bg-zinc-800'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Scrollable Workspace */}
      <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-5">
        {loadError && (
          <div className="px-3.5 py-2.5 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 text-xs font-medium text-rose-700 dark:text-rose-300 flex items-center gap-2">
            <AlertCircle size={15} className="shrink-0" />
            <span>{loadError}</span>
          </div>
        )}

        {/* TAB 1: OVERVIEW */}
        {activeTab === 'overview' && (
          <div className="space-y-5">
            {/* Endpoint Discovery Copy Bar */}
            <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-0.5 min-w-0">
                  <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1.5">
                    <Link2 size={13} />
                    <span>Native Android Endpoint Discovery</span>
                  </p>
                  <p className="text-xs sm:text-sm text-zinc-700 dark:text-zinc-300">
                    Connect your Android client to ingest live routes, pages, workflows, and schema automatically.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  <button
                    type="button"
                    onClick={() => copyToClipboard(manifestUrl, 'manifest')}
                    className="min-h-9 px-3 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
                  >
                    {copiedKey === 'manifest' ? <Check size={14} /> : <Copy size={14} />}
                    <span>{copiedKey === 'manifest' ? 'Copied Manifest' : 'Copy Manifest URL'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => copyToClipboard(openApiUrl, 'openapi')}
                    className="min-h-9 px-3 rounded-xl text-xs font-semibold border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-800 dark:text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
                  >
                    {copiedKey === 'openapi' ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
                    <span>{copiedKey === 'openapi' ? 'Copied OpenAPI' : 'Copy OpenAPI URL'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => copyToClipboard(mcpUrl, 'mcp')}
                    className="min-h-9 px-3 rounded-xl text-xs font-semibold border border-indigo-200 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/40 hover:bg-indigo-100 dark:hover:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
                  >
                    {copiedKey === 'mcp' ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
                    <span>{copiedKey === 'mcp' ? 'Copied MCP URL' : 'Copy MCP Server URL'}</span>
                  </button>
                </div>
              </div>

              <div className="px-3 py-2 rounded-lg bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 font-mono text-xs text-zinc-700 dark:text-zinc-300 select-all truncate">
                GET {manifestUrl}
              </div>

              {liveData && (
                <p className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                  Last code change {new Date(liveData.lastCodeChangeAt).toLocaleString()} · Scanned {new Date(liveData.scannedAt).toLocaleTimeString()} · {liveData.repairAgents?.length || 0} repair agents active
                  {liveData.stats?.staleDocs > 0 ? ` · ${liveData.stats.staleDocs} stale doc(s)` : ''}
                </p>
              )}
            </div>

            {/* 4-Metric Readiness Summary */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  Found in Code
                </p>
                <p className="font-display text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-1">
                  {completenessData?.summary ? `${completenessData.summary.discoveredPercent}%` : '…'}
                </p>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1 font-mono tabular-nums">
                  {liveData ? `${liveData.stats.routes} routes · ${liveData.stats.components} screens` : 'Scanning…'}
                </p>
              </div>
              <div className="p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  Documented
                </p>
                <p className="font-display text-2xl font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-50 mt-1">
                  {completenessData?.summary ? `${completenessData.summary.describedPercent}%` : '…'}
                </p>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1 font-mono tabular-nums">
                  {completenessData?.summary ? `${completenessData.summary.autoDiscoveredRoutes} auto-discovered` : 'Loading…'}
                </p>
              </div>
              <div className="p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  API Operations
                </p>
                <p className="font-display text-2xl font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-50 mt-1">
                  {manifestData?.apiOperationsCount ?? '…'}
                </p>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1">
                  Published in OpenAPI spec
                </p>
              </div>
              <div className="p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  Workflows
                </p>
                <p className="font-display text-2xl font-bold font-mono tabular-nums text-zinc-900 dark:text-zinc-50 mt-1">
                  {manifestData?.workflowsCount ?? '…'}
                </p>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1">
                  Step-by-step client flows
                </p>
              </div>
            </div>

            {/* Discovered Hubs */}
            <section className="space-y-2.5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                Discovered Hubs &amp; Access Controls
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(manifestData?.hubs || []).map((hub: any) => (
                  <div
                    key={hub.id}
                    className="p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 flex items-start gap-3"
                  >
                    <span className="w-8 h-8 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 flex items-center justify-center font-bold text-xs shrink-0">
                      {String(hub.name || '?').charAt(0)}
                    </span>
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs sm:text-sm font-semibold text-zinc-900 dark:text-zinc-50 truncate">
                          {hub.name}
                        </p>
                        <span className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 shrink-0">
                          {hub.entryRoute}
                        </span>
                      </div>
                      <p className="text-xs text-zinc-500 dark:text-zinc-400 line-clamp-2 leading-relaxed">
                        {hub.description}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {/* TAB 2: FEATURES */}
        {activeTab === 'features' && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
              <div className="relative flex-1">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" />
                <input
                  type="search"
                  value={featureSearch}
                  onChange={(e) => setFeatureSearch(e.target.value)}
                  placeholder="Search features, routes, or capabilities..."
                  className="w-full min-h-9 pl-9 pr-8 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                />
                {featureSearch && (
                  <button
                    type="button"
                    onClick={() => setFeatureSearch('')}
                    aria-label="Clear feature search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 flex items-center justify-center text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1 text-xs overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {['all', 'customer_store', 'owner_hub', 'manager_hub', 'operations_center'].map((h) => (
                  <button
                    key={h}
                    type="button"
                    onClick={() => setSelectedHubFilter(h)}
                    className={`min-h-8 px-2.5 rounded-lg font-semibold capitalize whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      selectedHubFilter === h
                        ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950'
                        : 'bg-zinc-100 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                    }`}
                  >
                    {h.replace('_', ' ')}
                  </button>
                ))}
              </div>
            </div>

            {filteredFeatures.length === 0 && filteredAutoFeatures.length === 0 ? (
              <div className="py-10 text-center rounded-xl border border-dashed border-zinc-200 dark:border-zinc-800 space-y-2">
                <p className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">No matching features found.</p>
                <button
                  type="button"
                  onClick={() => {
                    setFeatureSearch('');
                    setSelectedHubFilter('all');
                  }}
                  className="min-h-8 px-3 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-950 text-xs font-semibold cursor-pointer"
                >
                  Reset Filters
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {filteredFeatures.map((f: any) => (
                  <div
                    key={f.id}
                    className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-bold text-zinc-900 dark:text-zinc-50">{f.name}</span>
                          <span className="font-mono text-[11px] text-zinc-400">{f.id}</span>
                          <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-700">·</span>
                          <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                            {f.integrationStatus}
                          </span>
                        </div>
                        <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-1 leading-relaxed">{f.description}</p>
                      </div>
                      <span className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 shrink-0">
                        {f.route}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-3 border-t border-zinc-100 dark:border-zinc-800 text-xs">
                      <div className="space-y-1">
                        <p className="font-semibold text-zinc-500 uppercase tracking-wider text-[11px]">Business Rules</p>
                        <ul className="list-disc pl-4 space-y-0.5 text-zinc-600 dark:text-zinc-400">
                          {(f.businessRules || []).map((rule: string, i: number) => (
                            <li key={i}>{rule}</li>
                          ))}
                        </ul>
                      </div>
                      {f.nativeAndroidGuidelines && (
                        <div className="space-y-1 p-3 rounded-lg bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200/80 dark:border-zinc-800">
                          <p className="font-semibold text-emerald-700 dark:text-emerald-400 uppercase tracking-wider text-[11px]">
                            Android Recommendation
                          </p>
                          <p className="font-semibold text-zinc-900 dark:text-zinc-100">
                            {f.nativeAndroidGuidelines.suggestedComponent}
                          </p>
                          <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                            {f.nativeAndroidGuidelines.lifecycleConsiderations}
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                ))}

                {filteredAutoFeatures.length > 0 && (
                  <div className="space-y-2 pt-2">
                    <div className="space-y-0.5">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                        Auto-Discovered Routes ({filteredAutoFeatures.length})
                      </h4>
                      <p className="text-xs text-zinc-500 dark:text-zinc-400">
                        Detected directly from server route definitions with exact paths, guards, and request fields.
                      </p>
                    </div>
                    <div className="divide-y divide-zinc-200 dark:divide-zinc-800 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 overflow-hidden">
                      {filteredAutoFeatures.map((g: any) => (
                        <details key={g.id} className="group">
                          <summary className="cursor-pointer select-none px-4 py-3 flex items-center justify-between gap-2 hover:bg-zinc-50 dark:hover:bg-zinc-900/50 transition-colors">
                            <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">{g.name}</span>
                            <span className="text-xs font-mono tabular-nums text-amber-700 dark:text-amber-400 shrink-0">
                              {g.routes.length} endpoint{g.routes.length === 1 ? '' : 's'}
                            </span>
                          </summary>
                          <div className="px-4 py-3 space-y-2 border-t border-zinc-100 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-900/40">
                            {g.routes.map((r: any) => (
                              <div key={r.method + r.path} className="text-xs">
                                <p className="font-mono break-all">
                                  <strong className="text-emerald-700 dark:text-emerald-400">{r.method}</strong> {r.path}{' '}
                                  <span className="text-zinc-400">· {String(r.guard || '').replace(/\|/g, ' / ')}</span>
                                </p>
                                {(r.bodyFields?.length > 0 || r.queryFields?.length > 0) && (
                                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400 font-mono break-all mt-0.5">
                                    {r.bodyFields?.length > 0 ? `body: ${r.bodyFields.join(', ')}` : ''}
                                    {r.bodyFields?.length > 0 && r.queryFields?.length > 0 ? ' · ' : ''}
                                    {r.queryFields?.length > 0 ? `query: ${r.queryFields.join(', ')}` : ''}
                                  </p>
                                )}
                              </div>
                            ))}
                          </div>
                        </details>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* TAB 3: PAGES */}
        {activeTab === 'pages' && (
          <div className="space-y-4">
            <div className="divide-y divide-zinc-200 dark:divide-zinc-800 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 overflow-hidden">
              {pagesList.map((p: any) => (
                <div key={p.id} className="p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                        {p.path}
                      </span>
                      <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-700">·</span>
                      <h4 className="text-sm font-bold text-zinc-900 dark:text-zinc-50 truncate">{p.name}</h4>
                    </div>
                    <span className="text-xs font-mono text-zinc-400">{p.parentHub}</span>
                  </div>
                  <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">{p.description}</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-zinc-100 dark:border-zinc-800 text-xs">
                    <div>
                      <p className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider">Layout Hierarchy</p>
                      <p className="text-zinc-700 dark:text-zinc-300 font-mono text-[11px] mt-0.5">
                        {(p.layoutHierarchy || []).join(' → ')}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider">Responsive Grid</p>
                      <p className="text-zinc-700 dark:text-zinc-300 font-mono tabular-nums text-[11px] mt-0.5">
                        Mobile {p.responsiveBehavior?.mobileColumns} cols · Tablet {p.responsiveBehavior?.tabletColumns} cols · Desktop {p.responsiveBehavior?.desktopColumns} cols
                      </p>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {liveData?.undocumentedComponents?.length > 0 && (
              <section className="space-y-2">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  Additional Screen Components ({liveData.undocumentedComponents.length})
                </h4>
                <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 divide-y divide-zinc-100 dark:divide-zinc-800">
                  {liveData.undocumentedComponents.map((c: any) => (
                    <div key={c.file} className="px-4 py-2.5 text-xs flex items-center justify-between gap-2">
                      <span className="font-semibold text-zinc-900 dark:text-zinc-100 truncate">{c.name}</span>
                      <span className="font-mono text-[11px] tabular-nums text-zinc-400 shrink-0">{c.lines} lines</span>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}

        {/* TAB 4: WORKFLOWS */}
        {activeTab === 'workflows' && (
          <div className="space-y-3">
            {workflowsList.map((wf: any) => (
              <div key={wf.id} className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h4 className="text-sm font-bold text-zinc-900 dark:text-zinc-50">{wf.name}</h4>
                      <span className="text-[11px] font-mono text-zinc-400">{wf.id}</span>
                    </div>
                    <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-0.5">{wf.description}</p>
                  </div>
                  <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400 capitalize shrink-0">
                    Actor: {wf.primaryActor}
                  </span>
                </div>

                <ol className="divide-y divide-zinc-100 dark:divide-zinc-800 border-t border-zinc-100 dark:border-zinc-800">
                  {(wf.steps || []).map((step: any) => (
                    <li key={step.stepNumber} className="py-2.5 flex items-start gap-3 text-xs">
                      <span className="w-5 h-5 rounded-md bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 font-mono text-[11px] font-semibold text-zinc-700 dark:text-zinc-300 flex items-center justify-center shrink-0 mt-0.5">
                        {step.stepNumber}
                      </span>
                      <div className="min-w-0 space-y-0.5">
                        <p className="font-semibold text-zinc-900 dark:text-zinc-100">{step.title}</p>
                        <p className="text-zinc-600 dark:text-zinc-400">{step.action}</p>
                        {step.endpointCalled && (
                          <p className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
                            {step.endpointCalled}
                          </p>
                        )}
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
            ))}
          </div>
        )}

        {/* TAB 5: SCHEMA */}
        {activeTab === 'schema' && (
          <div className="space-y-4">
            {schemaList.map((sc: any) => (
              <div key={sc.entityName} className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 overflow-hidden">
                <div className="px-4 py-3 bg-zinc-50/70 dark:bg-zinc-900/50 border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-bold text-zinc-900 dark:text-zinc-50">{sc.entityName}</h4>
                    <p className="text-[11px] text-zinc-500 font-mono">Storage: {sc.storageFile}</p>
                  </div>
                  <span className="text-xs font-mono text-zinc-500 dark:text-zinc-400">
                    PK: <strong className="text-zinc-900 dark:text-zinc-100">{sc.primaryKey}</strong>
                  </span>
                </div>
                <div className="p-4 space-y-3">
                  <p className="text-xs text-zinc-600 dark:text-zinc-400">{sc.description}</p>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs divide-y divide-zinc-200 dark:divide-zinc-800">
                      <thead>
                        <tr className="text-zinc-500 font-semibold uppercase text-[11px]">
                          <th className="py-2 pr-3">Field</th>
                          <th className="py-2 pr-3">Type</th>
                          <th className="py-2 pr-3">Required</th>
                          <th className="py-2">Description</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                        {(sc.fields || []).map((f: any) => (
                          <tr key={f.name}>
                            <td className="py-2 pr-3 font-mono font-semibold text-zinc-900 dark:text-zinc-100 whitespace-nowrap">{f.name}</td>
                            <td className="py-2 pr-3 font-mono text-emerald-700 dark:text-emerald-400 whitespace-nowrap">{f.type}</td>
                            <td className="py-2 pr-3 text-zinc-600 dark:text-zinc-400 whitespace-nowrap">{f.required ? 'Required' : 'Optional'}</td>
                            <td className="py-2 text-zinc-500 dark:text-zinc-400">{f.description}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            ))}

            {liveData?.fields && (
              <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-4 space-y-2.5">
                <div>
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                    Live Observed Data Shapes
                  </h4>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                    Field names and types inspected from saved store data (values and credentials are never exposed).
                  </p>
                </div>
                <div className="space-y-1.5">
                  {Object.entries(liveData.fields).map(([entity, list]: any) => (
                    <details key={entity} className="rounded-lg bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200 dark:border-zinc-800 px-3.5 py-2.5">
                      <summary className="cursor-pointer select-none text-xs font-semibold capitalize text-zinc-900 dark:text-zinc-100">
                        {entity} · <span className="font-mono text-zinc-500">{list.length} fields</span>
                      </summary>
                      <p className="mt-2 text-[11px] font-mono text-zinc-600 dark:text-zinc-300 break-words leading-relaxed">
                        {list.map((f: any) => `${f.name}: ${f.type}`).join(' · ') || 'No data yet'}
                      </p>
                    </details>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}

        {/* TAB: AGENTS CONNECTED & HOW TO CONNECT */}
        {activeTab === 'agents' && (
          <div className="space-y-5">
            {/* Connected Agents Header & Quick Action */}
            <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5">
                <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-50 flex items-center gap-1.5">
                  <Bot size={15} className="text-emerald-600 dark:text-emerald-400" />
                  <span>Agents Connected ({activeAgentsCount})</span>
                </h3>
                <p className="text-xs text-zinc-600 dark:text-zinc-400">
                  Supports standard <strong>OAuth 2.1 + PKCE</strong> for Gemini and modern MCP clients (zero API key needed), plus manual integration keys.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                <button
                  type="button"
                  onClick={() => copyToClipboard(mcpUrl, 'agents-header-mcp')}
                  className="min-h-9 px-3 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
                >
                  {copiedKey === 'agents-header-mcp' ? <Check size={13} /> : <Copy size={13} />}
                  <span>{copiedKey === 'agents-header-mcp' ? 'Copied MCP URL' : 'Copy MCP URL'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setNewTokenName('Owner AI Agent');
                    setNewTokenRole('owner');
                    setActiveTab('tokens');
                  }}
                  className="min-h-9 px-3 rounded-xl text-xs font-semibold border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 hover:bg-zinc-100 dark:hover:bg-zinc-900 text-zinc-800 dark:text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors"
                >
                  <Key size={13} />
                  <span>Create API Key</span>
                </button>
              </div>
            </div>

            {tokenError && (
              <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:text-rose-300 flex items-center gap-2">
                <AlertCircle size={14} className="shrink-0" />
                <span>{tokenError}</span>
              </div>
            )}

            {/* OAuth 2.1 Connected AI Agents */}
            <section className="space-y-2.5">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 tabular-nums">
                OAuth 2.1 Connected Agents ({activeOAuthClients.length} active)
              </h4>

              {activeOAuthClients.length === 0 ? (
                <div className="py-5 px-4 text-center rounded-xl border border-dashed border-zinc-200 dark:border-zinc-800 space-y-1">
                  <p className="text-xs font-medium text-zinc-700 dark:text-zinc-300">No OAuth agents connected yet.</p>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Paste your MCP Server URL into Gemini and approve the connection in your browser — it will appear here automatically.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-zinc-200 dark:divide-zinc-800 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 overflow-hidden">
                  {activeOAuthClients.map((client: any) => {
                    const lastUsedMs = client.lastUsedAt ? Number(client.lastUsedAt) : 0;
                    const seenRecently = lastUsedMs > 0 && Date.now() - lastUsedMs < 24 * 60 * 60 * 1000;
                    const isOwner = client.role === 'owner';
                    return (
                      <div key={client.id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs sm:text-sm font-semibold text-zinc-900 dark:text-zinc-50">{client.clientName}</span>
                            <span className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400">OAuth 2.1</span>
                            <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-700">·</span>
                            <span className={`text-xs font-semibold ${seenRecently ? 'text-emerald-700 dark:text-emerald-400' : 'text-zinc-700 dark:text-zinc-300'}`}>
                              {seenRecently ? 'Active (last 24h)' : 'Connected'}
                            </span>
                          </div>
                          <p className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                            Access: {isOwner ? 'Owner Hub (29 MCP tools)' : 'Manager Hub (9 MCP tools)'}
                            {' · '}
                            {client.redirectDomain}
                            {' · '}
                            {client.lastUsedAt
                              ? `Last call ${new Date(client.lastUsedAt).toLocaleString()}`
                              : `Connected ${new Date(client.createdAt).toLocaleDateString()}`}
                          </p>
                        </div>

                        {confirmDisconnectOAuthId === client.id ? (
                          <div className="inline-flex items-center gap-1.5 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 rounded-lg px-2 py-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => void handleDisconnectOAuth(client.id)}
                              className="min-h-7 px-2.5 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
                            >
                              Disconnect
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDisconnectOAuthId(null)}
                              className="min-h-7 px-2 rounded-md text-xs font-medium text-zinc-600 dark:text-zinc-300 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDisconnectOAuthId(client.id)}
                            className="min-h-8 px-3 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 border border-rose-200 dark:border-rose-900/70 rounded-lg transition-colors cursor-pointer shrink-0"
                          >
                            Disconnect
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Active API Key Agents List */}
            <section className="space-y-2.5">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 tabular-nums">
                API Key Clients ({activeTokensCount} active)
              </h4>

              {activeTokens.length === 0 ? (
                <div className="py-5 px-4 text-center rounded-xl border border-dashed border-zinc-200 dark:border-zinc-800 space-y-1">
                  <p className="text-xs font-medium text-zinc-700 dark:text-zinc-300">No integration API keys connected yet.</p>
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Optional — use API keys only for Android apps or MCP clients that don&apos;t support OAuth sign-in.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-zinc-200 dark:divide-zinc-800 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 overflow-hidden">
                  {activeTokens.map((tok: any) => {
                    const lastUsedMs = tok.lastUsedAt ? new Date(tok.lastUsedAt).getTime() : 0;
                    const seenRecently = lastUsedMs > 0 && Date.now() - lastUsedMs < 24 * 60 * 60 * 1000;
                    const isOwnerKey = tok.role === 'owner';
                    return (
                      <div key={tok.id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs sm:text-sm font-semibold text-zinc-900 dark:text-zinc-50">{tok.name}</span>
                            <span className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400">{tok.keyPrefix}</span>
                            <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-700">·</span>
                            <span className={`text-xs font-semibold ${seenRecently ? 'text-emerald-700 dark:text-emerald-400' : tok.lastUsedAt ? 'text-zinc-700 dark:text-zinc-300' : 'text-amber-600 dark:text-amber-400'}`}>
                              {seenRecently ? 'Active (last 24h)' : tok.lastUsedAt ? 'Connected' : 'Ready (no calls yet)'}
                            </span>
                          </div>
                          <p className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                            Access: {isOwnerKey ? 'Owner Hub (29 MCP tools)' : 'Manager Hub (9 MCP tools)'}
                            {' · '}
                            {tok.lastUsedAt ? `Last call ${new Date(tok.lastUsedAt).toLocaleString()}` : `Created ${new Date(tok.createdAt).toLocaleDateString()}`}
                          </p>
                        </div>

                        {confirmRevokeId === tok.id ? (
                          <div className="inline-flex items-center gap-1.5 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 rounded-lg px-2 py-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => void handleRevokeToken(tok.id)}
                              className="min-h-7 px-2.5 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
                            >
                              Disconnect
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmRevokeId(null)}
                              className="min-h-7 px-2 rounded-md text-xs font-medium text-zinc-600 dark:text-zinc-300 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmRevokeId(tok.id)}
                            className="min-h-8 px-3 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 border border-rose-200 dark:border-rose-900/70 rounded-lg transition-colors cursor-pointer shrink-0"
                          >
                            Revoke
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* How to Connect Guide */}
            <section className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-4 space-y-4">
              <div>
                <h4 className="text-sm font-bold text-zinc-900 dark:text-zinc-50">
                  How to Connect Your AI Agent
                </h4>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                  Connect via Remote MCP so your agent calls native shop tools directly without shell command prompts.
                </p>
              </div>

              <div className="space-y-3">
                {/* Option 1: OAuth 2.1 for Gemini (Recommended) */}
                <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/70 p-3.5 space-y-2.5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-bold text-emerald-950 dark:text-emerald-200">
                        Option 1 — Connect Gemini via OAuth 2.1 (Recommended · No API Key Needed)
                      </p>
                      <p className="text-[11px] text-emerald-800/90 dark:text-emerald-300/90 mt-0.5">
                        Paste this URL into Gemini&apos;s MCP server setup. Gemini will open your shop&apos;s secure Sign In &amp; Approve screen automatically.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyToClipboard(mcpUrl, 'agents-mcp-url')}
                      className="min-h-8 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
                    >
                      {copiedKey === 'agents-mcp-url' ? <Check size={13} /> : <Copy size={13} />}
                      <span>{copiedKey === 'agents-mcp-url' ? 'Copied MCP URL' : 'Copy MCP URL'}</span>
                    </button>
                  </div>
                  <div className="px-3 py-2 rounded-lg bg-white dark:bg-zinc-950 border border-emerald-200 dark:border-emerald-900 text-[11px] font-mono text-zinc-800 dark:text-zinc-200 truncate select-all">
                    {mcpUrl}
                  </div>
                  <p className="text-[11px] text-emerald-900/80 dark:text-emerald-300/80">
                    Auth method: <strong>OAuth 2.1 + PKCE (S256)</strong> with automatic client registration &amp; token refresh. You can pick Owner or Manager access during approval and disconnect anytime above.
                  </p>
                </div>

                {/* Option 2: API Key for non-OAuth clients */}
                <div className="rounded-xl bg-zinc-50/80 dark:bg-zinc-900/50 border border-zinc-200 dark:border-zinc-800 p-3.5 space-y-2">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <p className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                      Option 2 — Manual API Key (for non-OAuth MCP clients &amp; Android apps)
                    </p>
                    <button
                      type="button"
                      onClick={() => copyToClipboard(buildAiAgentPrompt('owner', generatedSecretKey), 'agents-tab-prompt')}
                      className="min-h-7 px-2.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 hover:bg-zinc-100 dark:hover:bg-zinc-900 text-[11px] font-semibold text-zinc-700 dark:text-zinc-200 inline-flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      {copiedKey === 'agents-tab-prompt' ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
                      <span>{copiedKey === 'agents-tab-prompt' ? 'Copied Prompt' : 'Copy Agent Prompt'}</span>
                    </button>
                  </div>
                  <p className="text-[11px] text-zinc-600 dark:text-zinc-400">
                    Create an <code className="font-mono">int_...</code> key in the <strong>API Keys</strong> tab and send <code className="font-mono">X-Integration-Key: &lt;YOUR_KEY&gt;</code> (or <code className="font-mono">Authorization: Bearer &lt;YOUR_KEY&gt;</code>).
                  </p>
                </div>

                {/* Step 3 */}
                <div className="rounded-xl bg-zinc-50/80 dark:bg-zinc-900/50 border border-zinc-200 dark:border-zinc-800 p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                      Step 3 — Paste MCP Config JSON (for MCP-compatible clients)
                    </p>
                    <button
                      type="button"
                      onClick={() => copyToClipboard(mcpConfigSnippet, 'agents-mcp-json')}
                      className="min-h-7 px-2.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 hover:bg-zinc-100 dark:hover:bg-zinc-900 text-[11px] font-semibold text-zinc-700 dark:text-zinc-200 inline-flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      {copiedKey === 'agents-mcp-json' ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
                      <span>{copiedKey === 'agents-mcp-json' ? 'Copied JSON' : 'Copy JSON'}</span>
                    </button>
                  </div>
                  <pre className="p-3 rounded-lg bg-zinc-950 text-zinc-100 text-[11px] font-mono overflow-x-auto leading-relaxed select-all">
{mcpConfigSnippet}
                  </pre>
                </div>

                {/* Alternative OpenAPI & Batch */}
                <div className="rounded-xl bg-zinc-50/80 dark:bg-zinc-900/50 border border-zinc-200 dark:border-zinc-800 p-3.5 space-y-2">
                  <p className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                    Alternative — OpenAPI Tools &amp; Multi-Action Batch REST
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => copyToClipboard(openApiUrl, 'agents-openapi')}
                      className="min-h-8 px-3 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 hover:bg-zinc-100 dark:hover:bg-zinc-900 text-xs font-semibold text-zinc-700 dark:text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedKey === 'agents-openapi' ? <Check size={13} className="text-emerald-600" /> : <Copy size={13} />}
                      <span>{copiedKey === 'agents-openapi' ? 'Copied OpenAPI' : 'Copy OpenAPI URL'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => copyToClipboard(batchUrl, 'agents-batch')}
                      className="min-h-8 px-3 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 hover:bg-zinc-100 dark:hover:bg-zinc-900 text-xs font-semibold text-zinc-700 dark:text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {copiedKey === 'agents-batch' ? <Check size={13} className="text-emerald-600" /> : <Copy size={13} />}
                      <span>{copiedKey === 'agents-batch' ? 'Copied Batch URL' : 'Copy Batch API URL'}</span>
                    </button>
                  </div>
                </div>
              </div>
            </section>

            {/* Recent Agent Activity */}
            {recentAgentLogs.length > 0 && (
              <section className="space-y-2">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  Recent Agent Requests ({recentAgentLogs.length})
                </h4>
                <div className="divide-y divide-zinc-200 dark:divide-zinc-800 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 overflow-hidden">
                  {recentAgentLogs.map((log: any) => (
                    <div key={log.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0 flex items-center gap-2">
                        <span className="font-mono font-bold text-zinc-700 dark:text-zinc-200 shrink-0">{log.method}</span>
                        <span className="font-mono text-zinc-600 dark:text-zinc-300 truncate">{log.endpoint}</span>
                      </div>
                      <span className="font-mono tabular-nums text-[11px] text-zinc-500 dark:text-zinc-400 shrink-0">
                        {log.statusCode} · {new Date(log.timestamp).toLocaleTimeString()}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}

        {/* TAB 6: API KEYS */}
        {activeTab === 'tokens' && (
          <div className="space-y-5">
            <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-900/50 space-y-3.5">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
                <div>
                  <h3 className="text-sm font-bold text-zinc-900 dark:text-zinc-50">
                    Generate Integration API Key (Android App &amp; AI Agents)
                  </h3>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                    Create a revocable key for your Android app or an external AI agent. An <strong>Owner</strong> key grants full Owner Hub control (sales, Christmas/festive decor, settings, categories, products, orders, messages, promos, reviews, blacklist) while keeping passwords, recovery, and full resets blocked.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => copyToClipboard(buildAiAgentPrompt('owner'), 'agent-prompt-template')}
                  className="min-h-8 px-3 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 hover:bg-zinc-100 dark:hover:bg-zinc-900 text-xs font-semibold text-zinc-700 dark:text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
                >
                  {copiedKey === 'agent-prompt-template' ? <Check size={13} className="text-emerald-600" /> : <Bot size={13} />}
                  <span>{copiedKey === 'agent-prompt-template' ? 'Copied Guide' : 'Copy AI Agent Guide'}</span>
                </button>
              </div>

              {tokenError && (
                <div className="px-3 py-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs font-medium text-rose-700 dark:text-rose-300 flex items-center gap-2">
                  <AlertCircle size={14} className="shrink-0" />
                  <span>{tokenError}</span>
                </div>
              )}

              {generatedSecretKey && (
                <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 space-y-2.5">
                  <p className="text-xs font-semibold text-emerald-800 dark:text-emerald-200 flex items-center gap-1.5">
                    <CheckCircle2 size={14} className="shrink-0" />
                    <span>API key generated — copy it now. It will not be displayed again.</span>
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={generatedSecretKey}
                      className="flex-1 min-w-[200px] min-h-9 font-mono text-xs px-3 rounded-lg bg-white dark:bg-zinc-950 border border-emerald-300 dark:border-emerald-800 text-zinc-900 dark:text-zinc-50 select-all"
                    />
                    <button
                      type="button"
                      onClick={() => copyToClipboard(generatedSecretKey, 'secret')}
                      className="min-h-9 px-3.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      {copiedKey === 'secret' ? <Check size={14} /> : <Copy size={14} />}
                      <span>{copiedKey === 'secret' ? 'Copied' : 'Copy Key'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => copyToClipboard(buildAiAgentPrompt(generatedSecretRole, generatedSecretKey), 'secret-agent-prompt')}
                      className="min-h-9 px-3.5 bg-zinc-900 dark:bg-zinc-100 hover:bg-zinc-800 dark:hover:bg-white text-white dark:text-zinc-900 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      {copiedKey === 'secret-agent-prompt' ? <Check size={14} /> : <Bot size={14} />}
                      <span>{copiedKey === 'secret-agent-prompt' ? 'Copied Prompt + Key' : 'Copy AI Agent Prompt + Key'}</span>
                    </button>
                  </div>
                </div>
              )}

              <form onSubmit={handleCreateToken} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center">
                <input
                  type="text"
                  value={newTokenName}
                  onChange={(e) => setNewTokenName(e.target.value)}
                  placeholder="Key label (e.g. Owner AI Agent or Android APK)"
                  className="sm:col-span-5 min-h-10 px-3 text-xs rounded-xl bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-zinc-50 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                  required
                />
                <select
                  value={newTokenRole}
                  onChange={(e) => setNewTokenRole(e.target.value as 'owner' | 'service')}
                  aria-label="Key role"
                  className="sm:col-span-3 min-h-10 px-3 text-xs rounded-xl bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-zinc-50 font-semibold"
                >
                  <option value="service">Manager (orders &amp; messages)</option>
                  <option value="owner">Owner (full Owner Hub &amp; AI Agent)</option>
                </select>
                <select
                  value={newTokenDays}
                  onChange={(e) => setNewTokenDays(Number(e.target.value))}
                  aria-label="Key expires after"
                  className="sm:col-span-2 min-h-10 px-3 text-xs rounded-xl bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-zinc-900 dark:text-zinc-50 font-semibold"
                >
                  <option value={30}>30 days</option>
                  <option value={90}>90 days</option>
                  <option value={365}>1 year</option>
                  <option value={0}>Never expires</option>
                </select>
                <button
                  type="submit"
                  disabled={creatingToken || !newTokenName.trim()}
                  className="sm:col-span-2 min-h-10 px-3 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold rounded-xl cursor-pointer inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <Key size={13} />
                  <span>Generate</span>
                </button>
              </form>
            </div>

            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 tabular-nums">
                  Integration Keys ({activeTokensCount} active · {tokensList.length} total)
                </h4>
              </div>

              {tokensList.length === 0 ? (
                <div className="py-8 px-4 text-center rounded-xl border border-dashed border-zinc-200 dark:border-zinc-800">
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">No integration keys generated yet.</p>
                </div>
              ) : (
                <div className="divide-y divide-zinc-200 dark:divide-zinc-800 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 overflow-hidden">
                  {tokensList.map((tok: any) => (
                    <div key={tok.id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs sm:text-sm font-semibold text-zinc-900 dark:text-zinc-50">{tok.name}</span>
                          <span className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400">{tok.keyPrefix}</span>
                          <span aria-hidden="true" className="text-zinc-300 dark:text-zinc-700">·</span>
                          <span className={`text-xs font-semibold ${tok.revokedAt ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                            {tok.revokedAt ? 'Revoked' : 'Active'}
                          </span>
                        </div>
                        <p className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                          Role: {tok.role} · Created {new Date(tok.createdAt).toLocaleDateString()}
                          {tok.expiresAt ? ` · Expires ${new Date(tok.expiresAt).toLocaleDateString()}` : ' · Never expires'}
                          {tok.lastUsedAt && ` · Last used ${new Date(tok.lastUsedAt).toLocaleTimeString()}`}
                        </p>
                      </div>

                      {!tok.revokedAt && (
                        confirmRevokeId === tok.id ? (
                          <div className="inline-flex items-center gap-1.5 bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 rounded-lg px-2 py-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => void handleRevokeToken(tok.id)}
                              className="min-h-7 px-2.5 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
                            >
                              Confirm Revoke
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmRevokeId(null)}
                              className="min-h-7 px-2 rounded-md text-xs font-medium text-zinc-600 dark:text-zinc-300 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmRevokeId(tok.id)}
                            className="min-h-8 px-3 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 border border-rose-200 dark:border-rose-900/70 rounded-lg transition-colors cursor-pointer shrink-0"
                          >
                            Revoke
                          </button>
                        )
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {/* TAB 7: AUDIT LOGS */}
        {activeTab === 'audit' && (
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  Integration Audit Trail
                </h3>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Recent API discovery and authenticated Android sync queries (last 500 preserved).
                </p>
              </div>
              <div className="relative sm:w-64">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" />
                <input
                  type="search"
                  value={auditSearch}
                  onChange={(e) => setAuditSearch(e.target.value)}
                  placeholder="Filter endpoint, method, status..."
                  className="w-full min-h-9 pl-8 pr-7 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
                />
                {auditSearch && (
                  <button
                    type="button"
                    onClick={() => setAuditSearch('')}
                    aria-label="Clear audit search"
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 w-6 h-6 flex items-center justify-center text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
            </div>

            {filteredAudits.length === 0 ? (
              <div className="py-10 px-4 text-center rounded-xl border border-dashed border-zinc-200 dark:border-zinc-800">
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  {auditSearch ? 'No audit entries match your filter.' : 'No integration queries recorded yet.'}
                </p>
              </div>
            ) : (
              <div className="divide-y divide-zinc-100 dark:divide-zinc-800 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 font-mono text-xs overflow-hidden">
                {filteredAudits.map((log: any) => (
                  <div key={log.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`font-bold tabular-nums shrink-0 ${
                          log.statusCode >= 200 && log.statusCode < 300
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {log.statusCode}
                      </span>
                      <span className="font-bold text-zinc-900 dark:text-zinc-100 shrink-0">{log.method}</span>
                      <span className="text-zinc-600 dark:text-zinc-400 truncate">{log.endpoint}</span>
                    </div>
                    <div className="text-[11px] text-zinc-400 shrink-0 tabular-nums">
                      {new Date(log.timestamp).toLocaleTimeString()} · {log.authMethod}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </OwnerToolShell>
  );
};
