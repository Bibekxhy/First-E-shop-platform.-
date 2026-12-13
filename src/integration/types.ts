/**
 * Types for the Authorised Website Discovery and Android Integration System.
 * Supports zero-feature-loss replication by native mobile applications.
 */

export type RoleType = 'owner' | 'service' | 'customer' | 'public';

export type IntegrationStatus = 'ready_for_android' | 'verified' | 'requires_native_adapter' | 'unsupported_in_mobile';

export interface FieldDefinition {
  name: string;
  type: 'string' | 'number' | 'boolean' | 'array' | 'object' | 'date' | 'file';
  label?: string;
  required: boolean;
  description: string;
  validationRules?: string[];
  example?: any;
}

export interface ApiOperationMapping {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  path: string;
  summary: string;
  description: string;
  authRequired: boolean;
  requiredRole?: RoleType | RoleType[];
  requestBodyFields?: FieldDefinition[];
  queryParams?: FieldDefinition[];
  responses: Array<{
    statusCode: number;
    description: string;
    schemaRef?: string;
  }>;
  databaseImpact?: string;
  failureScenarios?: string[];
}

export interface FeatureDefinition {
  id: string;
  name: string;
  description: string;
  parentHub: 'customer_store' | 'owner_hub' | 'manager_hub' | 'operations_center' | 'shared_system';
  pageId: string;
  route: string;
  componentRefs: string[];
  requiredPermissions: string[];
  inputDefinitions: FieldDefinition[];
  outputDefinitions: FieldDefinition[];
  apiMappings: ApiOperationMapping[];
  businessRules: string[];
  assetReferences: string[];
  dependencies: string[];
  integrationStatus: IntegrationStatus;
  nativeAndroidGuidelines?: {
    suggestedComponent: string;
    lifecycleConsiderations: string;
    offlineSupport: boolean;
  };
}

export interface PageDefinition {
  id: string;
  path: string;
  name: string;
  parentHub: string;
  title: string;
  description: string;
  layoutHierarchy: string[];
  componentTree: Array<{
    name: string;
    role: string;
    children?: string[];
  }>;
  responsiveBehavior: {
    mobileColumns: number;
    tabletColumns: number;
    desktopColumns: number;
    breakpoints: Record<string, string>;
  };
  navigationTriggers: Array<{
    label: string;
    target: string;
    condition?: string;
  }>;
  states: {
    loading: string;
    empty: string;
    error: string;
  };
}

export interface ComponentSpecification {
  name: string;
  description: string;
  category: 'layout' | 'navigation' | 'modal' | 'form' | 'card' | 'feedback' | 'display';
  sourceFile: string;
  props: FieldDefinition[];
  interactiveElements: Array<{
    name: string;
    action: string;
    event: 'click' | 'change' | 'submit' | 'swipe' | 'voice' | 'long_press';
    behavior: string;
  }>;
  visualSpecs: {
    padding: string;
    borderRadius: string;
    background: string;
    elevation: string;
  };
}

export interface WorkflowStep {
  stepNumber: number;
  title: string;
  actor: 'customer' | 'owner' | 'manager' | 'system';
  action: string;
  inputData?: string[];
  endpointCalled?: string;
  validationRun?: string[];
  screenEffect: string;
  failureHandled: string;
}

export interface WorkflowDefinition {
  id: string;
  name: string;
  description: string;
  primaryActor: 'customer' | 'owner' | 'manager' | 'system';
  trigger: string;
  steps: WorkflowStep[];
  outcome: string;
  securityChecks: string[];
}

export interface DesignTokens {
  colors: {
    brand: Record<string, string>;
    neutralsLight: Record<string, string>;
    neutralsDark: Record<string, string>;
    semantic: Record<string, string>;
  };
  typography: {
    fontFamilies: {
      sans: string;
      mono: string;
    };
    fontSizes: Record<string, { size: string; lineHeight: string }>;
    fontWeights: Record<string, number>;
  };
  spacing: Record<string, string>;
  radii: Record<string, string>;
  shadows: Record<string, string>;
  themePresets: Array<{
    id: string;
    name: string;
    description: string;
    previewUrl?: string;
  }>;
  iconCatalog: string[];
}

export interface AssetReference {
  id: string;
  type: 'image' | 'icon' | 'theme_bg' | 'audio' | 'mascot';
  name: string;
  url: string;
  dimensions?: { width: number; height: number };
  description: string;
  isCustomizable: boolean;
}

export interface CompletenessReport {
  timestamp: string;
  version: string;
  summary: {
    totalPages: number;
    totalFeatures: number;
    totalComponents: number;
    totalWorkflows: number;
    totalApiOperations: number;
    totalAssets: number;
    totalPermissions: number;
    readinessScorePercent: number;
    describedPercent?: number;
    discoveredPercent?: number;
    liveRoutes?: number;
    describedRoutes?: number;
    autoDiscoveredRoutes?: number;
    staleDescriptions?: number;
    liveComponents?: number;
    autoDiscoveredComponents?: number;
    lastCodeChangeAt?: string | null;
    scannedAt?: string;
    statusBreakdown: Record<IntegrationStatus, number>;
  };
  coverageNotes: {
    fullyDiscoveredHubs: string[];
    nativeAdaptersRequired: string[];
    unsupportedOrWebOnlyAreas: string[];
  };
}

export interface IntegrationManifest {
  manifestVersion: string;
  generatedAt: string;
  checksum: string;
  website: {
    name: string;
    version: string;
    description: string;
    baseUrl: string;
    environment: string;
  };
  hubs: Array<{
    id: string;
    name: string;
    description: string;
    entryRoute: string;
    requiredRole: RoleType;
  }>;
  pagesCount: number;
  featuresCount: number;
  componentsCount: number;
  workflowsCount: number;
  apiOperationsCount: number;
  assetsCount: number;
  permissionsCount: number;
  endpoints: {
    manifest: string;
    pages: string;
    features: string;
    components: string;
    workflows: string;
    permissions: string;
    assets: string;
    schema: string;
    openapi: string;
    completeness: string;
    diff: string;
    live?: string;
  };
}

export interface IntegrationToken {
  id: string;
  name: string;
  keyPrefix: string;
  keyHash: string;
  role: 'owner' | 'service';
  createdAt: string;
  lastUsedAt?: string;
  revokedAt?: string;
  /** after this moment the key stops working */
  expiresAt?: string;
  /** 'shop' keys can run the shop's own routes with their role; others (older keys) only read the discovery pages */
  scope?: 'discovery' | 'shop';
  createdBy: string;
}

export interface IntegrationAuditLog {
  id: string;
  timestamp: string;
  clientIp: string;
  endpoint: string;
  method: string;
  authMethod: 'session_bearer' | 'api_key' | 'cookie' | 'anonymous';
  principalRole?: string;
  statusCode: number;
  userAgent: string;
}
