import { SHOP } from '../shopConfig';
/**
 * OpenAPI 3.0.3 Specification for the Store Backend API.
 * Provides formal endpoint documentation for automated client generators and Android HTTP clients.
 */

export const OPENAPI_SPEC = {
  openapi: '3.0.3',
  info: {
    title: SHOP.integrationApiTitle,
    version: '1.0.0',
    description: 'Production API specification powering the web storefront, operations center, self-healing background agents, and native Android application integration.'
  },
  servers: [
    { url: '/', description: 'Current Origin Server' }
  ],
  components: {
    securitySchemes: {
      BearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'Token',
        description: 'Session token obtained from /api/auth/login or /api/customers/login'
      },
      IntegrationKeyAuth: {
        type: 'apiKey',
        in: 'header',
        name: 'X-Integration-Key',
        description: 'Dedicated long-lived API key generated in Owner Hub for native Android application integration'
      },
      SessionCookie: {
        type: 'apiKey',
        in: 'cookie',
        name: 'np_session',
        description: 'HTTP-only session cookie'
      }
    },
    schemas: {
      ErrorResponse: {
        type: 'object',
        properties: {
          ok: { type: 'boolean', example: false },
          error: { type: 'string', example: 'Invalid credentials or request format' }
        },
        required: ['ok', 'error']
      },
      LoginRequest: {
        type: 'object',
        properties: {
          role: { type: 'string', enum: ['owner', 'service', 'customer'] },
          id: { type: 'string', example: 'owner' },
          password: { type: 'string', example: 'password123' }
        },
        required: ['role', 'id', 'password']
      },
      LoginResponse: {
        type: 'object',
        properties: {
          ok: { type: 'boolean', example: true },
          role: { type: 'string', example: 'owner' },
          token: { type: 'string', example: 's-9f8e7d6c5b4a3...' }
        },
        required: ['ok', 'role', 'token']
      },
      OrderItem: {
        type: 'object',
        properties: {
          productId: { type: 'string', example: 'p-101' },
          name: { type: 'string', example: 'Oversized Cotton Hoodie' },
          price: { type: 'number', example: 3500 },
          quantity: { type: 'number', example: 1 },
          selectedSize: { type: 'string', example: 'L' },
          token: { type: 'string', example: '829410F' },
          imageUrl: { type: 'string', example: '/api/img/abc12345.jpg' }
        },
        required: ['productId', 'name', 'price', 'quantity', 'selectedSize']
      },
      CustomerOrder: {
        type: 'object',
        properties: {
          id: { type: 'string', example: 'ord-1731150000000' },
          orderNumber: { type: 'number', example: 1042 },
          customerName: { type: 'string', example: 'Aarav Sharma' },
          customerPhone: { type: 'string', example: SHOP.defaultDeliveryPhone },
          address: { type: 'string', example: 'Kathmandu, Baneshwor, Ward 10' },
          status: { type: 'string', enum: ['pending', 'confirmed', 'shipped', 'cancelled'] },
          items: { type: 'array', items: { $ref: '#/components/schemas/OrderItem' } },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
          shippedAt: { type: 'string', format: 'date-time' }
        },
        required: ['id', 'orderNumber', 'customerName', 'customerPhone', 'status', 'items']
      },
      ChatRequest: {
        type: 'object',
        properties: {
          message: { type: 'string', example: 'Do you have black hoodies in size L?' },
          history: { type: 'array', items: { type: 'object' } }
        },
        required: ['message']
      },
      ChatResponse: {
        type: 'object',
        properties: {
          reply: { type: 'string', example: 'Yes! We have the Oversized Cotton Hoodie in Black, size L for Rs. 3500.' },
          cards: { type: 'array', items: { type: 'object' } },
          draft: { type: 'object' }
        },
        required: ['reply']
      }
    }
  },
  paths: {
    '/api/auth/login': {
      post: {
        summary: 'Authenticate account',
        description: 'Authenticates owner, delivery manager, or customer and returns a secure session token.',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/LoginRequest' } } }
        },
        responses: {
          '200': { description: 'Authenticated successfully', content: { 'application/json': { schema: { $ref: '#/components/schemas/LoginResponse' } } } },
          '401': { description: 'Invalid credentials', content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } } },
          '429': { description: 'Too many failed login attempts' }
        }
      }
    },
    '/api/auth/session': {
      get: {
        summary: 'Check session status',
        description: 'Returns the currently active authenticated session role and user ID.',
        security: [{ BearerAuth: [] }, { SessionCookie: [] }],
        responses: {
          '200': { description: 'Session valid' },
          '401': { description: 'No valid session' }
        }
      }
    },
    '/api/sync': {
      get: {
        summary: 'Fetch full shop data',
        description: 'Returns complete public store data (groups, public settings, categories, orders version).',
        responses: {
          '200': { description: 'Store catalog payload' }
        }
      }
    },
    '/api/sync/stream': {
      get: {
        summary: 'Real-time Server-Sent Events (SSE) Stream',
        description: 'Keeps client synchronized with inventory edits, price changes, and new order arrivals.',
        responses: {
          '200': { description: 'SSE Event Stream (text/event-stream)' }
        }
      }
    },
    '/api/groups': {
      put: {
        summary: 'Publish product catalog',
        description: 'Saves updated product catalog. Deleted items are automatically preserved in Recycle Bin.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { type: 'object', properties: { groups: { type: 'array' } } } } }
        },
        responses: {
          '200': { description: 'Groups published successfully' },
          '403': { description: 'Requires owner permissions' }
        }
      }
    },
    '/api/settings': {
      put: {
        summary: 'Update store settings',
        description: 'Updates branding, contacts, category sales, driver numbers, and discounts.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { type: 'object', properties: { settings: { type: 'object' } } } } }
        },
        responses: {
          '200': { description: 'Settings updated' },
          '403': { description: 'Requires owner permissions' }
        }
      }
    },
    '/api/orders': {
      post: {
        summary: 'Place or update customer order',
        description: 'Customers submit new orders; managers update order fulfillment status.',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { type: 'object', properties: { orders: { type: 'array' } } } } }
        },
        responses: {
          '200': { description: 'Orders saved' },
          '400': { description: 'Invalid order structure' }
        }
      }
    },
    '/api/chat': {
      post: {
        summary: 'AI Shopping Assistant conversation',
        description: 'Submits user query to Gemini AI proxy for clothing recommendations and order drafts.',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/ChatRequest' } } }
        },
        responses: {
          '200': { description: 'Chat response', content: { 'application/json': { schema: { $ref: '#/components/schemas/ChatResponse' } } } }
        }
      }
    },
    '/api/ops/center': {
      get: {
        summary: 'Operations Center health report',
        description: 'Fetches 11 system indicators and overall health.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }],
        responses: {
          '200': { description: 'Operations Center payload' }
        }
      }
    },
    '/api/ops/trash': {
      get: {
        summary: 'List recycle bin items',
        description: 'Lists deleted products and groups awaiting recovery or permanent deletion.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }],
        responses: {
          '200': { description: 'Recycle bin items' }
        }
      }
    },
    '/api/ops/trash/{id}/recover': {
      post: {
        summary: 'Recover deleted item',
        description: 'Restores deleted product or group additively back into the shop.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: 'Item recovered' }
        }
      }
    },
    '/api/ops/trash/{id}/purge': {
      post: {
        summary: 'Delete item forever',
        description: 'Permanently erases item. Requires confirm="DELETE".',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { type: 'object', properties: { confirm: { type: 'string', example: 'DELETE' } } } } }
        },
        responses: {
          '200': { description: 'Item purged' },
          '400': { description: 'Type DELETE to confirm' }
        }
      }
    },
    '/api/v1/integration/manifest': {
      get: {
        summary: 'Website Discovery Master Manifest',
        description: 'Returns the master metadata manifest for native Android replication with zero feature loss.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }],
        responses: {
          '200': { description: 'Complete discovery manifest' }
        }
      }
    },
    '/api/v1/integration/features': {
      get: {
        summary: 'Complete Feature Registry',
        description: 'Lists all discovered features with UI refs, API operations, input/outputs, and business rules.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }],
        responses: {
          '200': { description: 'Feature registry array' }
        }
      }
    },
    '/api/v1/integration/pages': {
      get: {
        summary: 'Discovered Pages & Routes',
        description: 'Returns all discovered pages, layouts, responsive rules, and navigation triggers.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }],
        responses: {
          '200': { description: 'Pages array' }
        }
      }
    },
    '/api/v1/integration/components': {
      get: {
        summary: 'Discovered Components & Specs',
        description: 'Lists frontend component definitions, interactive triggers, and visual specs.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }],
        responses: {
          '200': { description: 'Components array' }
        }
      }
    },
    '/api/v1/integration/workflows': {
      get: {
        summary: 'Documented Business Workflows',
        description: 'Step-by-step user journeys and backend operations.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }],
        responses: {
          '200': { description: 'Workflows array' }
        }
      }
    },
    '/api/v1/integration/permissions': {
      get: {
        summary: 'Permission Definitions & Role Matrix',
        description: 'Lists all role permissions (owner, manager, customer, public) and action security levels.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }],
        responses: {
          '200': { description: 'Permissions matrix' }
        }
      }
    },
    '/api/v1/integration/assets': {
      get: {
        summary: 'Theme Tokens & Asset Manifest',
        description: 'Design tokens, color palettes, fonts, radii, icons, and asset download references.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }],
        responses: {
          '200': { description: 'Design tokens and assets' }
        }
      }
    },
    '/api/v1/integration/schema': {
      get: {
        summary: 'Database Entities & Schemas',
        description: 'Entity schemas, field definitions, and relational mappings.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }],
        responses: {
          '200': { description: 'Schemas array' }
        }
      }
    },
    '/api/v1/integration/completeness': {
      get: {
        summary: 'Integration Completeness Report',
        description: 'Real audit report calculating discovery completeness percentage across all hubs.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }],
        responses: {
          '200': { description: 'Completeness report' }
        }
      }
    },
    '/api/v1/integration/diff': {
      post: {
        summary: 'Feature Change Detection & Diff',
        description: 'Compares client manifest checksum with current website version and identifies additions/modifications.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { type: 'object', properties: { savedChecksum: { type: 'string' } } } } }
        },
        responses: {
          '200': { description: 'Diff report' }
        }
      }
    }
  }
};
