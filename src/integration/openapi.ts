import { SHOP } from '../shopConfig';
/**
 * OpenAPI 3.0.3 Specification for the Store Backend API.
 * Provides formal endpoint documentation for automated client generators and native mobile HTTP clients.
 */

export const OPENAPI_SPEC = {
  openapi: '3.0.3',
  info: {
    title: SHOP.integrationApiTitle,
    version: '2.0.0',
    description: 'Production API specification powering the web storefront, operations center, self-healing background agents, Delivery Manager Hub, Driver app, and native Android application integration.'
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
        description: 'Session token obtained from /api/auth/login or /api/customers/login, or a dedicated int_ API key'
      },
      IntegrationKeyAuth: {
        type: 'apiKey',
        in: 'header',
        name: 'X-Integration-Key',
        description: 'Dedicated API key (int_...) generated in Owner Hub or via /api/v1/integration/staff-keys for native Android/Manager apps'
      },
      DriverKeyAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'DriverToken',
        description: 'Driver token obtained from POST /api/v1/driver/login using a short numeric driver code'
      },
      SessionCookie: {
        type: 'apiKey',
        in: 'cookie',
        name: 'np_session',
        description: 'HTTP-only signed session cookie'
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
          customerNumber: { type: 'string', example: 'C1001' },
          address: { type: 'string', example: 'Kathmandu, Baneshwor, Ward 10' },
          status: {
            type: 'string',
            enum: ['pending', 'accepted', 'out_for_delivery', 'completed', 'cancelled', 'rejected', 'returned']
          },
          packing: { type: 'boolean', description: 'True when an accepted order has been marked as packing' },
          packingAt: { type: 'string', format: 'date-time' },
          deliveredAt: { type: 'string', format: 'date-time' },
          rejectReason: { type: 'string', example: 'out_of_stock' },
          driverId: { type: 'string' },
          driverPhone: { type: 'string' },
          items: { type: 'array', items: { $ref: '#/components/schemas/OrderItem' } },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' }
        },
        required: ['id', 'orderNumber', 'customerName', 'customerPhone', 'status', 'items']
      },
      OrderActionRequest: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['accept', 'packing', 'reject', 'out_for_delivery', 'completed', 'returned']
          },
          by: { type: 'string', description: 'Optional short manager display name tagged in order activity logs' },
          reason: { type: 'string', description: 'Optional reason when rejecting or returning' }
        },
        required: ['action']
      },
      StaffKeySummary: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          role: { type: 'string', enum: ['owner', 'manager'] },
          expiresAt: { type: 'string' },
          createdAt: { type: 'string', format: 'date-time' },
          lastUsedAt: { type: 'string', format: 'date-time' },
          revoked: { type: 'boolean' }
        }
      },
      DriverAccount: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          phone: { type: 'string' },
          districts: { type: 'array', items: { type: 'string' } },
          active: { type: 'boolean' }
        }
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
          '200': { description: 'Session status' }
        }
      }
    },
    '/api/sync': {
      get: {
        summary: 'Fetch shop data snapshot',
        description: 'Returns public store data (groups, public settings, categories, versions) plus role-scoped orders when signed in.',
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
        description: 'Customers submit new orders; managers and owner update order fulfillment status.',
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
    '/api/stock/out-of-stock': {
      post: {
        summary: 'Mark order items out of stock',
        description: 'Flags selected product(s) out of stock and places the open order on stock-hold (rejectReason: out_of_stock).',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  orderId: { type: 'string' },
                  productIds: { type: 'array', items: { type: 'string' } }
                },
                required: ['orderId', 'productIds']
              }
            }
          }
        },
        responses: {
          '200': { description: 'Products marked out of stock and order placed on hold' },
          '409': { description: 'Order is already finished' }
        }
      }
    },
    '/api/stock/restock': {
      post: {
        summary: 'Restock a product',
        description: 'Clears out-of-stock flag on a product with an optional finite stock quantity (1–999) or unlimited stock.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  productId: { type: 'string' },
                  restockQty: { type: 'integer', minimum: 1, maximum: 999 }
                },
                required: ['productId']
              }
            }
          }
        },
        responses: {
          '200': { description: 'Product restocked' },
          '404': { description: 'Product not found' }
        }
      }
    },
    '/api/stock/restock-orders': {
      post: {
        summary: 'Release orders waiting for stock',
        description: 'Restores selected stock-held orders back into active fulfillment.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  orderIds: { type: 'array', items: { type: 'string' } }
                },
                required: ['orderIds']
              }
            }
          }
        },
        responses: {
          '200': { description: 'Orders released from stock hold' }
        }
      }
    },
    '/api/ai-classify-product': {
      post: {
        summary: 'AI product classifier',
        description: 'Classifies apparel category, subcategory, and metadata using active Gemini models.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: {
          '200': { description: 'Classification result' },
          '429': { description: 'AI rate limit exceeded' }
        }
      }
    },
    '/api/ai-infer-size-chart': {
      post: {
        summary: 'AI size chart generator',
        description: 'Infers garment size chart rows using active Gemini models.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: {
          '200': { description: 'Inferred size chart' },
          '429': { description: 'AI rate limit exceeded' }
        }
      }
    },
    '/api/owner/nepal-trends': {
      post: {
        summary: 'AI Nepal fashion trend insights',
        description: 'Owner-only seasonal fashion trend suggestions for Nepal.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: {
          '200': { description: 'Trend insights' },
          '403': { description: 'Owner only' }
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
        description: 'Fetches system health indicators and overall status.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }],
        responses: { '200': { description: 'Operations Center payload' } }
      }
    },
    '/api/ops/trash': {
      get: {
        summary: 'List recycle bin items',
        description: 'Lists deleted products and groups awaiting recovery or permanent deletion.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }],
        responses: { '200': { description: 'Recycle bin items' } }
      }
    },
    '/api/ops/trash/{id}/recover': {
      post: {
        summary: 'Recover deleted item',
        description: 'Restores deleted product or group additively back into the shop.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Item recovered' } }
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
    '/api/v1/integration/whoami': {
      get: {
        summary: 'Verify API key or staff session',
        description: 'Lightweight auth probe returning role, auth source (key or sign-in), key name, expiry, shop name, and unlocked hubs.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: {
          '200': { description: 'Authenticated Owner or Manager identity' },
          '401': { description: 'Missing, invalid, revoked, or customer-only credential' }
        }
      }
    },
    '/api/v1/integration/overview': {
      get: {
        summary: 'Owner dashboard overview',
        description: 'Returns server-computed sales totals (today/month/all), product counts, category count, order breakdown, and online/registered customer counts.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'Owner overview metrics' }, '403': { description: 'Owner only' } }
      }
    },
    '/api/v1/integration/sales-trend': {
      get: {
        summary: 'Owner sales trend (Nepal time)',
        description: 'Daily revenue, order counts, top 5 products, and top 5 districts for the last 7, 14, or 30 days.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        parameters: [{ in: 'query', name: 'days', required: false, schema: { type: 'integer', enum: [7, 14, 30] } }],
        responses: { '200': { description: 'Sales trend series' }, '403': { description: 'Owner only' } }
      }
    },
    '/api/v1/integration/daily-report': {
      get: {
        summary: 'Owner daily report',
        description: 'Today vs. yesterday sales, orders placed/pending, new customers, top product, and stock-out waiting list.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'Daily report snapshot' }, '403': { description: 'Owner only' } }
      }
    },
    '/api/v1/integration/staff-keys': {
      get: {
        summary: 'List shop API keys (Owner Hub app)',
        description: 'Lists shop-scoped integration keys without hashes.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'Keys list' }, '403': { description: 'Owner only' } }
      },
      post: {
        summary: 'Create a Manager API key',
        description: 'Issues a new Manager (service) API key with 5-minute creation cooldown. Optional days=0 creates a non-expiring key.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  name: { type: 'string', minLength: 1, maxLength: 40 },
                  days: { type: 'integer', minimum: 0, maximum: 365 }
                },
                required: ['name']
              }
            }
          }
        },
        responses: {
          '200': { description: 'Created Manager API key (secret returned once)' },
          '429': { description: '5-minute creation cooldown active' }
        }
      }
    },
    '/api/v1/integration/staff-keys/{id}': {
      delete: {
        summary: 'Revoke a Manager API key',
        description: 'Revokes a manager-role shop key. Owner keys must be revoked on the website via /api/v1/integration/tokens/{id}.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Key revoked' }, '403': { description: 'Cannot revoke owner key from app' }, '404': { description: 'Key not found' } }
      }
    },
    '/api/v1/integration/tokens': {
      get: {
        summary: 'List all integration tokens (owner browser session only)',
        description: 'Requires an interactive Owner sign-in session (API keys cannot manage tokens here).',
        security: [{ BearerAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'Token summaries' }, '403': { description: 'Requires real owner session' } }
      },
      post: {
        summary: 'Create integration token (owner browser session only)',
        description: 'Creates an Owner or Manager (service) API key with optional expiry (0 = never) and scope (shop | discovery).',
        security: [{ BearerAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'Token created (apiKey returned once)' }, '403': { description: 'Requires real owner session' } }
      }
    },
    '/api/v1/integration/tokens/{id}': {
      delete: {
        summary: 'Revoke integration token (owner browser session only)',
        security: [{ BearerAuth: [] }, { SessionCookie: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Token revoked' }, '404': { description: 'Token not found' } }
      }
    },
    '/api/v1/integration/audit': {
      get: {
        summary: 'Owner integration audit log',
        description: 'Returns the last 500 integration API / key audit entries.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'Audit logs' }, '403': { description: 'Owner only' } }
      }
    },
    '/api/v1/integration/orders': {
      get: {
        summary: 'List orders for fulfillment',
        description: 'Returns visible orders formatted for Manager and Owner apps, including tracking state, packing flag, and customer photo version.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'Orders list' } }
      }
    },
    '/api/v1/integration/orders-activity': {
      get: {
        summary: 'Recent order activity feed',
        description: 'Shows which manager or driver acted on each order and when.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'Activity log' } }
      }
    },
    '/api/v1/integration/day-summary': {
      get: {
        summary: 'Manager daily summary',
        description: 'Counts of orders waiting, packing, out for delivery, completed, and rejected/cancelled for the current Nepal day.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'Day summary counters' } }
      }
    },
    '/api/v1/integration/orders/{id}/action': {
      post: {
        summary: 'Advance or update order status',
        description: 'Executes a validated fulfillment transition: accept → packing → out_for_delivery → completed (or reject / returned).',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/OrderActionRequest' } } }
        },
        responses: { '200': { description: 'Updated order' }, '404': { description: 'Order not found' }, '409': { description: 'Invalid transition' } }
      }
    },
    '/api/v1/integration/orders/{id}/assign-driver': {
      post: {
        summary: 'Assign or unassign a delivery driver',
        description: 'Assigns a registered driver account to an order that is packing or out_for_delivery.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { type: 'object', properties: { driverId: { type: 'string', nullable: true } } } } }
        },
        responses: { '200': { description: 'Updated order with driver assignment' }, '404': { description: 'Order or driver not found' }, '409': { description: 'Order not eligible for driver assignment' } }
      }
    },
    '/api/v1/integration/orders/{id}/track': {
      post: {
        summary: 'Publish live GPS position for an order',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Tracking point stored' } }
      },
      delete: {
        summary: 'Stop live GPS tracking for an order',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Tracking stopped' } }
      }
    },
    '/api/v1/integration/orders/{id}/tracking': {
      get: {
        summary: 'Get live tracking state, route line & ETA',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Tracking payload' }, '404': { description: 'Order not found' } }
      }
    },
    '/api/v1/integration/orders/{id}/proof': {
      get: {
        summary: 'Get delivery proof photo',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Proof metadata and image' } }
      },
      post: {
        summary: 'Upload delivery proof photo',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Proof photo saved' } }
      }
    },
    '/api/v1/integration/orders/{id}/notes': {
      get: {
        summary: 'List internal staff notes on an order',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Notes list' } }
      },
      post: {
        summary: 'Add internal staff note on an order',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: { text: { type: 'string', maxLength: 300 }, by: { type: 'string' } },
                required: ['text']
              }
            }
          }
        },
        responses: { '200': { description: 'Note added' } }
      }
    },
    '/api/v1/integration/orders/{id}/message': {
      post: {
        summary: 'Send message to customer from an order',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: { text: { type: 'string', maxLength: 300 }, by: { type: 'string' } },
                required: ['text']
              }
            }
          }
        },
        responses: { '200': { description: 'Message sent' }, '409': { description: 'Order has no registered customer account' } }
      }
    },
    '/api/v1/integration/drivers': {
      get: {
        summary: 'List delivery driver accounts',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'Drivers list and PIN digit length' } }
      },
      post: {
        summary: 'Create a delivery driver account',
        description: 'Creates a driver account and returns its short login code once.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'Driver created with one-time login code' }, '400': { description: 'Validation error' } }
      }
    },
    '/api/v1/integration/drivers/{id}': {
      patch: {
        summary: 'Update delivery driver account',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Driver updated' } }
      },
      delete: {
        summary: 'Revoke/delete delivery driver account',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Driver deleted' } }
      }
    },
    '/api/v1/integration/drivers/{id}/reset-code': {
      post: {
        summary: 'Reset a driver login code',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'New driver code returned once' } }
      }
    },
    '/api/v1/integration/products': {
      get: {
        summary: 'List products (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'Products list' }, '403': { description: 'Owner only' } }
      },
      post: {
        summary: 'Create product (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'Product created' }, '403': { description: 'Owner only' } }
      }
    },
    '/api/v1/integration/products/{id}': {
      patch: {
        summary: 'Update product (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Product updated' }, '403': { description: 'Owner only' } }
      },
      delete: {
        summary: 'Delete product to recycle bin (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Product deleted safely' }, '403': { description: 'Owner only' } }
      }
    },
    '/api/v1/integration/products/{id}/photo': {
      post: {
        summary: 'Upload product photo (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Photo uploaded and linked' }, '403': { description: 'Owner only' } }
      }
    },
    '/api/v1/integration/groups': {
      get: {
        summary: 'List product groups & categories (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'Product groups' }, '403': { description: 'Owner only' } }
      },
      post: {
        summary: 'Create a new product group (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '201': { description: 'Product group created' }, '400': { description: 'Invalid input' }, '403': { description: 'Owner only' } }
      }
    },
    '/api/v1/integration/groups/{id}': {
      patch: {
        summary: 'Update a product group name, category, subcategory, gender, or visibility (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Product group updated' }, '404': { description: 'Group not found' } }
      },
      delete: {
        summary: 'Delete a product group and move items to recycle bin (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Product group deleted' }, '404': { description: 'Group not found' }, '409': { description: 'Customers waiting for restock' } }
      }
    },
    '/api/v1/integration/customers': {
      get: {
        summary: 'List customers (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'Customers list' }, '403': { description: 'Owner only' } }
      }
    },
    '/api/v1/integration/customer-insights': {
      get: {
        summary: 'Customer repeat & district insights (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'Customer insights' }, '403': { description: 'Owner only' } }
      }
    },
    '/api/v1/integration/staff-performance': {
      get: {
        summary: 'Manager activity & live location summary (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'Manager performance summary' }, '403': { description: 'Owner only' } }
      }
    },
    '/api/v1/integration/shop': {
      get: {
        summary: 'Read shop settings summary (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'Shop settings' }, '403': { description: 'Owner only' } }
      },
      patch: {
        summary: 'Patch shop settings (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'Shop settings updated' }, '403': { description: 'Owner only' } }
      }
    },
    '/api/v1/integration/agent-capabilities': {
      get: {
        summary: 'AI Agent self-discovery capabilities manifest (role-aware)',
        description: 'Returns a structured, LLM-ready JSON catalog of every capability available to the caller key, including live categories, sale themes, festive page decor themes, and security boundaries.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'AI agent capability manifest' }, '401': { description: 'Unauthorized' } }
      }
    },
    '/api/v1/integration/settings': {
      get: {
        summary: 'Read all non-secret Owner Hub settings (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'Full public Owner Hub settings' }, '403': { description: 'Owner only' } }
      },
      patch: {
        summary: 'Update any non-secret Owner Hub settings (owner only)',
        description: 'Delegates to canonical settings validation, repricing, Supabase sync, and live SSE broadcast while stripping secret keys.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'Settings updated' }, '400': { description: 'Validation error' }, '403': { description: 'Owner only' } }
      }
    },
    '/api/v1/integration/sales': {
      get: {
        summary: 'Inspect active sales, global discount, festive page decor, and theme catalogs (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'Sales and festive decor state' }, '403': { description: 'Owner only' } }
      }
    },
    '/api/v1/integration/sales/activate': {
      post: {
        summary: 'Activate and configure festive or category sale + optional page decor in one call (owner only)',
        description: 'Supports presets like christmas, dashain, tihar, black-friday, english-new-year, valentines, winter-sale, with % off or flat Rs. price, category targeting, timer duration, and festive snowfall/decor.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'Sale activated' }, '400': { description: 'Invalid sale configuration' }, '403': { description: 'Owner only' } }
      }
    },
    '/api/v1/integration/sales/stop': {
      post: {
        summary: 'Stop active category sale, store-wide discount, and/or festive page decor (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'Sale and/or decor stopped' }, '403': { description: 'Owner only' } }
      }
    },
    '/api/v1/integration/sales/ledger': {
      get: {
        summary: 'Read completed sales ledger and totals (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'Sales ledger and summary' }, '403': { description: 'Owner only' } }
      }
    },
    '/api/v1/integration/page-decor': {
      patch: {
        summary: 'Configure storefront festive page decoration theme, effectLevel, customTitle, and activationMode (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'Page decoration updated' }, '400': { description: 'Invalid theme or parameter' }, '403': { description: 'Owner only' } }
      }
    },
    '/api/v1/integration/categories': {
      get: {
        summary: 'List all storefront categories, subcategories, visibility flags, and product counts (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'Categories list' }, '403': { description: 'Owner only' } }
      },
      post: {
        summary: 'Add a new storefront category with optional subcategories (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '201': { description: 'Category created' }, '400': { description: 'Validation error' }, '403': { description: 'Owner only' } }
      }
    },
    '/api/v1/integration/categories/reorder': {
      put: {
        summary: 'Reorder storefront categories by orderedIds array (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'Categories reordered' }, '400': { description: 'Invalid orderedIds' }, '403': { description: 'Owner only' } }
      }
    },
    '/api/v1/integration/categories/{id}': {
      patch: {
        summary: 'Edit category name, description, emoji, sticker, visibility, or subcategories (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Category updated' }, '404': { description: 'Category not found' } }
      },
      delete: {
        summary: 'Remove (soft-delete) a category without losing products (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Category removed' }, '404': { description: 'Category not found' } }
      }
    },
    '/api/v1/integration/categories/{id}/restore': {
      post: {
        summary: 'Restore a soft-deleted storefront category (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Category restored' }, '404': { description: 'Category not found' } }
      }
    },
    '/api/v1/integration/messages': {
      get: {
        summary: 'List customer direct-message inbox threads (owner & manager)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'Direct-chat inbox threads and unread totals' } }
      }
    },
    '/api/v1/integration/messages/{customerNumber}': {
      get: {
        summary: 'Read full direct-message conversation history for a customer',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        parameters: [{ in: 'path', name: 'customerNumber', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Customer conversation threads' } }
      }
    },
    '/api/v1/integration/messages/{customerNumber}/reply': {
      post: {
        summary: 'Reply to a customer direct-message thread (triggers live sync & push)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        parameters: [{ in: 'path', name: 'customerNumber', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Reply sent' }, '404': { description: 'Customer or thread not found' } }
      }
    },
    '/api/v1/integration/messages/{customerNumber}/read': {
      post: {
        summary: 'Mark customer direct-message thread(s) as read',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        parameters: [{ in: 'path', name: 'customerNumber', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Marked read' } }
      }
    },
    '/api/v1/integration/promos': {
      get: {
        summary: 'List all promo codes (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'Promo codes' }, '403': { description: 'Owner only' } }
      },
      post: {
        summary: 'Create a promo code (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '201': { description: 'Promo code created' }, '400': { description: 'Invalid promo' }, '409': { description: 'Duplicate code' } }
      }
    },
    '/api/v1/integration/promos/{id}': {
      patch: {
        summary: 'Update, pause, or activate a promo code (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Promo code updated' }, '404': { description: 'Promo not found' } }
      },
      delete: {
        summary: 'Delete a promo code (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Promo code deleted' }, '404': { description: 'Promo not found' } }
      }
    },
    '/api/v1/integration/feedback': {
      get: {
        summary: 'List all customer product reviews (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'Product reviews' }, '403': { description: 'Owner only' } }
      }
    },
    '/api/v1/integration/feedback/{id}': {
      patch: {
        summary: 'Hide or unhide a customer review (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Review updated' }, '404': { description: 'Review not found' } }
      },
      delete: {
        summary: 'Delete a customer review (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Review deleted' }, '404': { description: 'Review not found' } }
      }
    },
    '/api/v1/integration/reports': {
      get: {
        summary: 'List grouped customer problem reports (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'Problem reports' }, '403': { description: 'Owner only' } }
      }
    },
    '/api/v1/integration/reports/{id}': {
      delete: {
        summary: 'Dismiss or resolve a customer problem report (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Report dismissed' }, '404': { description: 'Report not found' } }
      }
    },
    '/api/v1/integration/blacklist': {
      get: {
        summary: 'List blacklisted customers, phones, and emails (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'Blacklist entries' }, '403': { description: 'Owner only' } }
      },
      post: {
        summary: 'Blacklist a customer, phone, or email and revoke sessions (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'Blacklisted' }, '400': { description: 'Invalid input' } }
      },
      delete: {
        summary: 'Remove a customer, phone, or email from the blacklist (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'Unblacklisted' }, '404': { description: 'Entry not found' } }
      }
    },
    '/api/v1/integration/trash': {
      get: {
        summary: 'List deleted products and groups in the recycle bin (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'Recycle bin entries' }, '403': { description: 'Owner only' } }
      }
    },
    '/api/v1/integration/trash/{id}/restore': {
      post: {
        summary: 'Restore a deleted product or group from the recycle bin (owner only)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Item restored to catalog' }, '404': { description: 'Trash entry not found' } }
      }
    },
    '/api/v1/driver/login': {
      post: {
        summary: 'Driver login with numeric code',
        responses: { '200': { description: 'Driver session details' }, '401': { description: 'Invalid code' } }
      }
    },
    '/api/v1/driver/orders': {
      get: {
        summary: 'List orders assigned or available to driver',
        security: [{ DriverKeyAuth: [] }],
        responses: { '200': { description: 'Driver orders and counts' } }
      }
    },
    '/api/v1/driver/orders/{id}/action': {
      post: {
        summary: 'Driver order status action',
        description: 'Driver marks an eligible order as out_for_delivery or completed.',
        security: [{ DriverKeyAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Order updated' }, '409': { description: 'Order not assigned to driver' } }
      }
    },
    '/api/v1/driver/orders/{id}/track': {
      post: {
        summary: 'Publish driver live GPS coordinate',
        security: [{ DriverKeyAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Location updated' } }
      },
      delete: {
        summary: 'Stop driver live GPS sharing',
        security: [{ DriverKeyAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Tracking stopped' } }
      }
    },
    '/api/v1/driver/orders/{id}/tracking': {
      get: {
        summary: 'Get driver view of order live tracking',
        security: [{ DriverKeyAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Driver tracking payload' } }
      }
    },
    '/api/v1/driver/orders/{id}/ask-location': {
      post: {
        summary: 'Ask customer to share live location',
        security: [{ DriverKeyAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Location request sent' }, '429': { description: 'Cooldown active' } }
      }
    },
    '/api/v1/driver/orders/{id}/proof': {
      post: {
        summary: 'Upload delivery proof photo (driver)',
        security: [{ DriverKeyAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Proof uploaded' } }
      }
    },
    '/api/v1/integration/live': {
      get: {
        summary: 'Live code scan of routes, components, and data shapes',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }],
        responses: { '200': { description: 'Live scan payload' } }
      }
    },
    '/api/v1/integration/manifest': {
      get: {
        summary: 'Website Discovery Master Manifest',
        description: 'Returns the master metadata manifest for native Android replication with zero feature loss.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }],
        responses: { '200': { description: 'Complete discovery manifest' } }
      }
    },
    '/api/v1/integration/features': {
      get: {
        summary: 'Complete Feature Registry',
        description: 'Lists all discovered features with UI refs, API operations, input/outputs, and business rules.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }],
        responses: { '200': { description: 'Feature registry array' } }
      }
    },
    '/api/v1/integration/pages': {
      get: {
        summary: 'Discovered Pages & Routes',
        description: 'Returns all discovered pages, layouts, responsive rules, and navigation triggers.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }],
        responses: { '200': { description: 'Pages array' } }
      }
    },
    '/api/v1/integration/components': {
      get: {
        summary: 'Discovered Components & Specs',
        description: 'Lists frontend component definitions, interactive triggers, and visual specs.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }],
        responses: { '200': { description: 'Components array' } }
      }
    },
    '/api/v1/integration/workflows': {
      get: {
        summary: 'Documented Business Workflows',
        description: 'Step-by-step user journeys and backend operations.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }],
        responses: { '200': { description: 'Workflows array' } }
      }
    },
    '/api/v1/integration/permissions': {
      get: {
        summary: 'Permission Definitions & Role Matrix',
        description: 'Lists all role permissions (owner, manager, customer, public) and action security levels.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }],
        responses: { '200': { description: 'Permissions matrix' } }
      }
    },
    '/api/v1/integration/assets': {
      get: {
        summary: 'Theme Tokens & Asset Manifest',
        description: 'Design tokens, color palettes, fonts, radii, icons, and asset download references.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }],
        responses: { '200': { description: 'Design tokens and assets' } }
      }
    },
    '/api/v1/integration/schema': {
      get: {
        summary: 'Database Entities & Schemas',
        description: 'Entity schemas, field definitions, and relational mappings.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }],
        responses: { '200': { description: 'Schemas array' } }
      }
    },
    '/api/v1/integration/completeness': {
      get: {
        summary: 'Integration Completeness Report',
        description: 'Real audit report calculating discovery completeness percentage across all hubs.',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }],
        responses: { '200': { description: 'Completeness report' } }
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
        responses: { '200': { description: 'Diff report' } }
      }
    },
    '/api/v1/integration/openapi.json': {
      get: {
        summary: 'OpenAPI 3.0.3 specification (router alias)',
        security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }],
        responses: { '200': { description: 'OpenAPI JSON document' } }
      }
    },
    '/api/auth/owner-backup-codes': {
      get: { summary: 'Owner backup codes status', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Backup code count' } } },
      post: { summary: 'Generate new owner backup codes', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Codes generated (shown once)' } } }
    },
    '/api/categories/verify-remove': {
      post: { summary: 'Verify safe category removal', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Verification result' } } }
    },
    '/api/products/verify-delete': {
      post: { summary: 'Verify safe product deletion', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Verification result' } } }
    },
    '/api/owner/customers': {
      get: { summary: 'List registered customers (owner)', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Customers list' } } }
    },
    '/api/owner/customers-live': {
      get: { summary: 'List live online customers', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Live presence' } } }
    },
    '/api/owner/blacklist': {
      post: { summary: 'Blacklist customer or device', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Blacklisted' } } }
    },
    '/api/owner/unblacklist': {
      post: { summary: 'Remove blacklist entry', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Unblacklisted' } } }
    },
    '/api/owner/feedback': {
      get: { summary: 'List customer reviews for moderation', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Reviews list' } } }
    },
    '/api/owner/feedback/{id}/hide': {
      post: { summary: 'Hide or unhide review', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }], responses: { '200': { description: 'Updated' } } }
    },
    '/api/owner/backup': {
      get: { summary: 'Download owner backup snapshot', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Backup JSON' } } }
    },
    '/api/owner/backup/email': {
      post: { summary: 'Email backup snapshot to owner', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Emailed' } } }
    },
    '/api/owner/backup/restore-people': {
      post: { summary: 'Restore customer directory from backup', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Restored' } } }
    },
    '/api/owner/mail/connect': {
      post: { summary: 'Start owner recovery mail verification', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Started' } } }
    },
    '/api/owner/mail/connect/{id}': {
      get: { summary: 'Get mail verification status', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }], responses: { '200': { description: 'Status' } } }
    },
    '/api/owner/mail/connect/{id}/confirm': {
      post: { summary: 'Confirm mail verification code', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }], responses: { '200': { description: 'Confirmed' } } }
    },
    '/api/owner/push-keys': {
      get: { summary: 'Get Web Push key readiness', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Status' } } }
    },
    '/api/owner/push/stats': {
      get: { summary: 'Get Web Push subscriber stats', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Stats' } } }
    },
    '/api/owner/push/sale-broadcast': {
      post: { summary: 'Broadcast sale push notification', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Broadcast queued' } } }
    },
    '/api/owner/seo/audit': {
      get: { summary: 'Run SEO audit', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'SEO audit' } } }
    },
    '/api/promos': {
      get: { summary: 'List promo codes', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Promos' } } },
      post: { summary: 'Create promo code', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Created' } } }
    },
    '/api/promos/{id}': {
      put: { summary: 'Update promo code', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }], responses: { '200': { description: 'Updated' } } },
      delete: { summary: 'Delete promo code', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }], responses: { '200': { description: 'Deleted' } } }
    },
    '/api/reports': {
      get: { summary: 'List customer problem reports', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Reports' } } },
      post: { summary: 'Submit a customer problem report', tags: ['Customer'], security: [{ BearerAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Report submitted' } } }
    },
    '/api/sales/ledger': {
      get: { summary: 'Read completed sales ledger', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Ledger' } } }
    },
    '/api/sales/reset': {
      post: { summary: 'Reset sales reporting baseline', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Reset' } } }
    },
    '/api/reset/start': {
      post: { summary: 'Start guarded full reset', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Challenge started' } } }
    },
    '/api/reset/cancel': {
      post: { summary: 'Cancel pending reset', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Cancelled' } } }
    },
    '/api/reset': {
      post: { summary: 'Execute confirmed shop reset', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Reset complete' } } }
    },
    '/api/restore/begin': {
      post: { summary: 'Begin chunked restore session', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Session started' } } }
    },
    '/api/restore/chunk': {
      post: { summary: 'Upload chunked restore part', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Chunk accepted' } } }
    },
    '/api/restore/commit': {
      post: { summary: 'Commit chunked restore', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Committed' } } }
    },
    '/api/ops/boot': {
      get: { summary: 'Boot guard diagnostics', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Boot status' } } }
    },
    '/api/ops/health': {
      get: { summary: 'Deep system health report', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Health report' } } }
    },
    '/api/ops/summary': {
      get: { summary: 'Operations error & latency summary', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Summary' } } }
    },
    '/api/ops/safe-mode/clear': {
      post: { summary: 'Clear safe mode flag', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Cleared' } } }
    },
    '/api/ops/head/run': {
      post: { summary: 'Run Head Agent diagnostics & repairs', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Run started' } } }
    },
    '/api/ops/head/latest': {
      get: { summary: 'Get latest Head Agent report', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Latest report' } } }
    },
    '/api/ops/head/{id}': {
      get: { summary: 'Get Head Agent report by ID', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }], responses: { '200': { description: 'Report' } } }
    },
    '/api/ops/watchdog': {
      get: { summary: 'Get watchdog status', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Watchdog' } } }
    },
    '/api/ops/incidents': {
      get: { summary: 'List operational incidents', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Incidents' } } }
    },
    '/api/ops/data-check': {
      post: { summary: 'Run data integrity check', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Check results' } } }
    },
    '/api/ops/data-heal': {
      post: { summary: 'Run automatic data healer', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Heal results' } } }
    },
    '/api/ops/durable': {
      get: { summary: 'Durable cloud backend status', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Durable status' } } }
    },
    '/api/ops/backup/run': {
      post: { summary: 'Create durable cloud backup', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Backup created' } } }
    },
    '/api/ops/backup/verify': {
      post: { summary: 'Verify durable backup integrity', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Verified' } } }
    },
    '/api/ops/mirror/sync': {
      post: { summary: 'Sync cloud mirror now', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Synced' } } }
    },
    '/api/ops/mirror/release': {
      post: { summary: 'Release cloud mirror hold', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Released' } } }
    },
    '/api/ops/recovery/run': {
      post: { summary: 'Run safe cloud recovery', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Recovered' } } }
    },
    '/api/ops/restore/preview': {
      get: { summary: 'Preview cloud restore diff', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Preview diff' } } }
    },
    '/api/ops/restore/approve': {
      post: { summary: 'Approve and apply cloud restore', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Restored' } } }
    },
    '/api/ops/keys-backup': {
      get: { summary: 'Encrypted keys backup status', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Status' } } }
    },
    '/api/ops/keys-backup/run': {
      post: { summary: 'Run encrypted keys backup', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Backed up' } } }
    },
    '/api/ops/trash/purge-all': {
      post: { summary: 'Purge all recycle bin items', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Purged' } } }
    },
    '/api/ops/email': {
      get: { summary: 'Inspect email queue', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Email queue' } } }
    },
    '/api/ops/email/retry': {
      post: { summary: 'Retry single email job', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Retried' } } }
    },
    '/api/ops/email/retry-failed': {
      post: { summary: 'Retry all failed emails', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Re-queued' } } }
    },
    '/api/ops/email/forget-bounce': {
      post: { summary: 'Clear bounced email record', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Cleared' } } }
    },
    '/api/ops/email/diagnostic': {
      get: { summary: 'Email SMTP diagnostic report', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Diagnostic' } } }
    },
    '/api/ops/email/diagnostic/probe': {
      post: { summary: 'Run SMTP diagnostic probe', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Probe result' } } }
    },
    '/api/ops/supabase/status': {
      get: { summary: 'Supabase mirror status', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Supabase status' } } }
    },
    '/api/ops/supabase/bootstrap-buckets': {
      post: { summary: 'Ensure Supabase Storage buckets exist', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Buckets verified' } } }
    },
    '/api/ops/supabase/backfill': {
      post: { summary: 'Backfill local data to Supabase', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Backfill complete' } } }
    },
    '/api/ops/supabase/verify': {
      get: { summary: 'Verify Supabase mirror consistency', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Verified' } } }
    },
    '/api/ops/repair': {
      get: { summary: 'Repair hub agent status', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Repair hub status' } } }
    },
    '/api/ops/live': {
      get: { summary: 'Live repair hub events feed', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Recent repair events since cursor' } } }
    },
    '/api/v1/openapi.json': {
      get: { summary: 'OpenAPI 3.0.3 spec', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Dynamic OpenAPI 3.0.3 JSON document' } } }
    },
    '/api/v1/mcp': {
      get: { summary: 'Remote MCP server discovery metadata or SSE stream', tags: ['AI Agent & MCP'], security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'MCP discovery metadata or event stream' } } },
      post: { summary: 'Remote MCP Streamable HTTP JSON-RPC 2.0 endpoint (initialize, tools/list, tools/call)', tags: ['AI Agent & MCP'], security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'JSON-RPC 2.0 MCP response' }, '202': { description: 'Notification accepted' } } },
      delete: { summary: 'Terminate MCP Streamable HTTP session', tags: ['AI Agent & MCP'], security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Session closed' } } }
    },
    '/api/v1/integration/batch': {
      post: { summary: 'Execute up to 15 /api/v1/integration/* API actions sequentially in a single request', tags: ['AI Agent & MCP'], security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Batch execution results' }, '400': { description: 'Invalid batch payload or disallowed path' } } }
    },
    '/.well-known/oauth-protected-resource': {
      get: { summary: 'RFC 9728 OAuth 2.0 Protected Resource Metadata for Remote MCP', tags: ['AI Agent & MCP'], responses: { '200': { description: 'Protected resource metadata JSON' } } }
    },
    '/.well-known/oauth-protected-resource/api/v1/mcp': {
      get: { summary: 'RFC 9728 path-aware OAuth 2.0 Protected Resource Metadata for /api/v1/mcp', tags: ['AI Agent & MCP'], responses: { '200': { description: 'Protected resource metadata JSON' } } }
    },
    '/.well-known/oauth-authorization-server': {
      get: { summary: 'RFC 8414 OAuth 2.0 Authorization Server Metadata', tags: ['AI Agent & MCP'], responses: { '200': { description: 'Authorization server metadata JSON' } } }
    },
    '/api/v1/oauth/register': {
      post: { summary: 'RFC 7591 OAuth 2.1 Dynamic Client Registration for MCP clients', tags: ['AI Agent & MCP'], responses: { '201': { description: 'Registered OAuth client metadata' }, '400': { description: 'Invalid redirect_uri' } } }
    },
    '/oauth/authorize': {
      get: { summary: 'OAuth 2.1 + PKCE browser authorization and approval screen', tags: ['AI Agent & MCP'], responses: { '200': { description: 'HTML authorization form' }, '400': { description: 'Invalid client or redirect_uri' } } },
      post: { summary: 'Submit OAuth 2.1 authorization approval or denial (issues single-use code)', tags: ['AI Agent & MCP'], responses: { '303': { description: 'Redirect to validated client redirect_uri with code or error' }, '401': { description: 'Invalid Owner/Manager credentials' } } }
    },
    '/api/v1/oauth/token': {
      post: { summary: 'OAuth 2.1 token exchange (PKCE S256 authorization_code & rotated refresh_token)', tags: ['AI Agent & MCP'], responses: { '200': { description: 'Issued Bearer access_token and refresh_token' }, '400': { description: 'Invalid grant or PKCE mismatch' } } }
    },
    '/api/v1/oauth/revoke': {
      post: { summary: 'RFC 7009 OAuth token revocation endpoint', tags: ['AI Agent & MCP'], responses: { '200': { description: 'Token revoked (idempotent)' } } }
    },
    '/api/v1/integration/oauth-clients': {
      get: { summary: 'List connected OAuth 2.1 MCP agents (Owner session only)', tags: ['AI Agent & MCP'], security: [{ BearerAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'List of connected OAuth grants' } } }
    },
    '/api/v1/integration/oauth-clients/{id}': {
      delete: { summary: 'Disconnect and revoke an OAuth 2.1 MCP agent (Owner session only)', tags: ['AI Agent & MCP'], security: [{ BearerAuth: [] }, { SessionCookie: [] }], parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }], responses: { '200': { description: 'OAuth agent disconnected' }, '404': { description: 'Grant not found' } } }
    },
    // Authentication, Owner Setup & Device Approval
    '/api/auth/unified-login': {
      post: { summary: 'Unified sign-in across customer, manager, and owner roles', tags: ['Authentication'], responses: { '200': { description: 'Authenticated session issued' }, '401': { description: 'Invalid credentials' } } }
    },
    '/api/auth/logout': {
      post: { summary: 'Sign out and revoke active session token', tags: ['Authentication'], security: [{ BearerAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Signed out' } } }
    },
    '/api/auth/setup-owner': {
      post: { summary: 'First-run owner credential setup', tags: ['Authentication'], responses: { '200': { description: 'Owner configured' } } }
    },
    '/api/auth/credentials/owner': {
      post: { summary: 'Update owner login ID, password, or recovery email', tags: ['Authentication'], security: [{ BearerAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Owner credentials updated' } } }
    },
    '/api/auth/credentials/service': {
      post: { summary: 'Update manager login ID or passkey', tags: ['Authentication'], security: [{ BearerAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Manager credentials updated' } } }
    },
    '/api/auth/send-verification-code': {
      post: { summary: 'Send email verification code for staff recovery', tags: ['Authentication'], responses: { '200': { description: 'Verification code sent' } } }
    },
    '/api/auth/verify-code': {
      post: { summary: 'Verify staff email recovery code', tags: ['Authentication'], responses: { '200': { description: 'Code verified' } } }
    },
    '/api/auth/reset-password': {
      post: { summary: 'Reset staff password using verified recovery code', tags: ['Authentication'], responses: { '200': { description: 'Password reset' } } }
    },
    '/api/auth/owner-approval/status': {
      post: { summary: 'Check pending owner new-device email approval status', tags: ['Authentication'], responses: { '200': { description: 'Approval status' } } }
    },
    '/api/auth/owner-approval/resend': {
      post: { summary: 'Resend owner new-device approval email', tags: ['Authentication'], responses: { '200': { description: 'Approval email resent' } } }
    },
    '/owner-approve': {
      get: { summary: 'Render owner new-device approval confirmation page', tags: ['Authentication'], responses: { '200': { description: 'HTML approval page' } } },
      post: { summary: 'Approve or deny pending owner device sign-in', tags: ['Authentication'], responses: { '200': { description: 'Decision recorded' } } }
    },
    // Customer Account Self-Service, Photos, Reviews, Promos & Presence
    '/api/customers/register': {
      post: { summary: 'Register a new customer account', tags: ['Customer'], responses: { '200': { description: 'Customer registered and signed in' } } }
    },
    '/api/customers/login': {
      post: { summary: 'Sign in a customer with phone/email/customer number and 6-digit PIN', tags: ['Customer'], responses: { '200': { description: 'Customer session issued' }, '401': { description: 'Invalid credentials' } } }
    },
    '/api/customers/update': {
      post: { summary: 'Update signed-in customer profile, address, and delivery pin', tags: ['Customer'], security: [{ BearerAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Profile updated' } } }
    },
    '/api/customers/preferences': {
      post: { summary: 'Save customer UI preferences (theme, sounds, notifications)', tags: ['Customer'], security: [{ BearerAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Preferences saved' } } }
    },
    '/api/customers/change-pin': {
      post: { summary: 'Change signed-in customer 6-digit login PIN', tags: ['Customer'], security: [{ BearerAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'PIN updated' } } }
    },
    '/api/customers/forgot': {
      post: { summary: 'Request customer PIN recovery code by email', tags: ['Customer'], responses: { '200': { description: 'Recovery code dispatched' } } }
    },
    '/api/customers/reset-pin': {
      post: { summary: 'Reset customer login PIN with recovery code', tags: ['Customer'], responses: { '200': { description: 'PIN reset' } } }
    },
    '/api/customers/email-code': {
      post: { summary: 'Send email verification code for customer email binding', tags: ['Customer'], security: [{ BearerAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Code sent' } } }
    },
    '/api/customers/set-email': {
      post: { summary: 'Verify and bind customer email address', tags: ['Customer'], security: [{ BearerAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Email bound' } } }
    },
    '/api/customers/{num}/photo': {
      get: { summary: 'Fetch customer profile avatar image', tags: ['Customer'], parameters: [{ in: 'path', name: 'num', required: true, schema: { type: 'string' } }], responses: { '200': { description: 'Avatar image' } } }
    },
    '/api/customers/me/photo': {
      put: { summary: 'Upload or replace signed-in customer avatar photo', tags: ['Customer'], security: [{ BearerAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Avatar saved' } } },
      delete: { summary: 'Remove signed-in customer avatar photo', tags: ['Customer'], security: [{ BearerAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Avatar removed' } } }
    },
    '/api/customers/me/photo-info': {
      get: { summary: 'Get signed-in customer avatar metadata and version', tags: ['Customer'], security: [{ BearerAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Avatar metadata' } } }
    },
    '/api/feedback/summary': {
      get: { summary: 'Get aggregate product ratings summary across catalog', tags: ['Feedback'], responses: { '200': { description: 'Ratings summary map' } } }
    },
    '/api/feedback/{productId}': {
      get: { summary: 'List customer reviews for a product', tags: ['Feedback'], parameters: [{ in: 'path', name: 'productId', required: true, schema: { type: 'string' } }], responses: { '200': { description: 'Product reviews' } } }
    },
    '/api/feedback': {
      post: { summary: 'Submit or update a customer product rating and review', tags: ['Feedback'], security: [{ BearerAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Review saved' } } }
    },
    '/api/feedback/{id}': {
      delete: { summary: 'Delete a product review (author or owner)', tags: ['Feedback'], security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }], responses: { '200': { description: 'Review deleted' } } }
    },
    '/api/promos/check': {
      post: { summary: 'Validate a promo code against subtotal, district, and customer eligibility', tags: ['Promos'], security: [{ BearerAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Promo evaluation result' } } }
    },
    '/api/promos/usage/{code}': {
      get: { summary: 'Inspect redemption count and history for a promo code', tags: ['Promos'], security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], parameters: [{ in: 'path', name: 'code', required: true, schema: { type: 'string' } }], responses: { '200': { description: 'Promo usage' } } }
    },
    '/api/messages/read': {
      post: { summary: 'Mark direct shop-to-customer messages as read', tags: ['Messaging'], security: [{ BearerAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Marked read' } } }
    },
    '/api/presence/ping': {
      post: { summary: 'Heartbeat online shopper presence', tags: ['Presence'], responses: { '200': { description: 'Presence recorded' } } }
    },
    '/api/presence/leave': {
      post: { summary: 'Clear online shopper presence on unload', tags: ['Presence'], responses: { '200': { description: 'Presence cleared' } } }
    },
    // Customer Delivery Tracking, Chat, Realtime Sync & Push
    '/api/orders/{id}/track': {
      get: { summary: 'Fetch live driver GPS coordinates for customer order', tags: ['Tracking'], security: [{ BearerAuth: [] }, { SessionCookie: [] }], parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }], responses: { '200': { description: 'Live tracking point' } } }
    },
    '/api/orders/{id}/tracking': {
      get: { summary: 'Fetch full delivery route, ETA, and rider status for customer order', tags: ['Tracking'], security: [{ BearerAuth: [] }, { SessionCookie: [] }], parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }], responses: { '200': { description: 'Tracking state' } } }
    },
    '/api/orders/{id}/share-location': {
      post: { summary: 'Share live customer GPS location with delivery rider', tags: ['Tracking'], security: [{ BearerAuth: [] }, { SessionCookie: [] }], parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }], responses: { '200': { description: 'Customer location updated' } } },
      delete: { summary: 'Stop sharing live customer GPS location', tags: ['Tracking'], security: [{ BearerAuth: [] }, { SessionCookie: [] }], parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }], responses: { '200': { description: 'Location sharing stopped' } } }
    },
    '/api/orders/{id}/location-ask': {
      get: { summary: 'Check if rider requested live location pin from customer', tags: ['Tracking'], security: [{ BearerAuth: [] }, { SessionCookie: [] }], parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }], responses: { '200': { description: 'Location ask status' } } }
    },
    '/api/chat/health': {
      get: { summary: 'AI shopping assistant provider health check', tags: ['AI'], responses: { '200': { description: 'AI provider readiness' } } }
    },
    '/api/chat/limit': {
      get: { summary: 'Check remaining daily and per-minute AI assistant quota', tags: ['AI'], responses: { '200': { description: 'Remaining quota' } } }
    },
    '/api/chat/messages': {
      post: { summary: 'Send a direct shop support chat message', tags: ['Messaging'], security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Message stored' } } }
    },
    '/api/chat/read': {
      post: { summary: 'Mark support chat thread messages as read', tags: ['Messaging'], security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Thread marked read' } } }
    },
    '/api/sync/ticket': {
      post: { summary: 'Issue a short-lived SSE ticket for authenticated real-time streams', tags: ['Sync'], security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'SSE ticket issued' } } }
    },
    '/api/push/key': {
      get: { summary: 'Get public VAPID key for Web Push subscription', tags: ['Push'], responses: { '200': { description: 'Public VAPID key' } } }
    },
    '/api/push/subscribe': {
      post: { summary: 'Register push notification subscription for customer or staff', tags: ['Push'], security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Subscribed' } } }
    },
    '/api/push/unsubscribe': {
      post: { summary: 'Remove push notification subscription', tags: ['Push'], security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Unsubscribed' } } }
    },
    // Online Payments (eSewa / Khalti / Test Sandbox)
    '/api/pay/config': {
      get: { summary: 'Get enabled payment methods and public gateway config', tags: ['Payments'], responses: { '200': { description: 'Payment config' } } }
    },
    '/api/pay/start': {
      post: { summary: 'Initiate an eSewa, Khalti, or sandbox payment session', tags: ['Payments'], security: [{ BearerAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Payment session created' } } }
    },
    '/api/pay/verify': {
      post: { summary: 'Verify completed payment callback and mark order paid', tags: ['Payments'], responses: { '200': { description: 'Payment verification result' } } }
    },
    '/api/pay/status': {
      get: { summary: 'Check payment transaction status by reference', tags: ['Payments'], security: [{ BearerAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Payment status' } } }
    },
    '/api/pay/return/esewa': {
      get: { summary: 'eSewa payment success redirect handler', tags: ['Payments'], responses: { '200': { description: 'Redirect or confirmation' } } }
    },
    '/api/pay/return/esewa-failed': {
      get: { summary: 'eSewa payment failure redirect handler', tags: ['Payments'], responses: { '200': { description: 'Failure redirect' } } }
    },
    '/api/pay/return/khalti': {
      get: { summary: 'Khalti payment callback redirect handler', tags: ['Payments'], responses: { '200': { description: 'Callback handled' } } }
    },
    '/api/pay/mock/{ref}': {
      get: { summary: 'Sandbox payment test checkout page', tags: ['Payments'], parameters: [{ in: 'path', name: 'ref', required: true, schema: { type: 'string' } }], responses: { '200': { description: 'Mock payment page' } } }
    },
    '/api/pay/mock/{ref}/{action}': {
      post: { summary: 'Simulate sandbox payment success or failure', tags: ['Payments'], parameters: [{ in: 'path', name: 'ref', required: true, schema: { type: 'string' } }, { in: 'path', name: 'action', required: true, schema: { type: 'string' } }], responses: { '200': { description: 'Mock result applied' } } }
    },
    // Public Storefront Catalog, Media, Health & Telemetry
    '/api/public/catalog': {
      get: { summary: 'Cached public storefront catalog payload with ETag/304 support', tags: ['Public Catalog'], responses: { '200': { description: 'Public catalog JSON' }, '304': { description: 'Not modified' } } }
    },
    '/api/public/categories/{slug}': {
      get: { summary: 'Cached public category listing by SEO slug', tags: ['Public Catalog'], parameters: [{ in: 'path', name: 'slug', required: true, schema: { type: 'string' } }], responses: { '200': { description: 'Category products JSON' } } }
    },
    '/api/public/products/{key}': {
      get: { summary: 'Cached public product detail by slug, code, or ID', tags: ['Public Catalog'], parameters: [{ in: 'path', name: 'key', required: true, schema: { type: 'string' } }], responses: { '200': { description: 'Product detail JSON' } } }
    },
    '/api/public/product-share-code/{key}': {
      get: { summary: 'Resolve product share code metadata for deep links', tags: ['Public Catalog'], parameters: [{ in: 'path', name: 'key', required: true, schema: { type: 'string' } }], responses: { '200': { description: 'Share metadata' } } }
    },
    '/api/img/{name}': {
      get: { summary: 'Serve immutable optimized product image or thumbnail', tags: ['Media'], parameters: [{ in: 'path', name: 'name', required: true, schema: { type: 'string' } }], responses: { '200': { description: 'Image bytes' } } }
    },
    '/api/og/storefront.jpg': {
      get: { summary: 'Dynamic OpenGraph social preview image for storefront', tags: ['SEO'], responses: { '200': { description: 'JPEG image' } } }
    },
    '/api/og/category-image/{slug}': {
      get: { summary: 'Dynamic OpenGraph social preview image for a category', tags: ['SEO'], parameters: [{ in: 'path', name: 'slug', required: true, schema: { type: 'string' } }], responses: { '200': { description: 'JPEG image' } } }
    },
    '/api/og/product-image/{key}': {
      get: { summary: 'Dynamic OpenGraph social preview image for a product', tags: ['SEO'], parameters: [{ in: 'path', name: 'key', required: true, schema: { type: 'string' } }], responses: { '200': { description: 'JPEG image' } } }
    },
    '/api/health': {
      get: { summary: 'Server health and graceful-drain probe (returns 503 when draining)', tags: ['Health'], responses: { '200': { description: 'Healthy' }, '503': { description: 'Draining' } } }
    },
    '/health': {
      get: { summary: 'Lightweight container liveness/readiness probe', tags: ['Health'], responses: { '200': { description: 'Healthy' }, '503': { description: 'Draining' } } }
    },
    '/healthz': {
      get: { summary: 'Kubernetes/Cloud Run health probe alias', tags: ['Health'], responses: { '200': { description: 'Healthy' }, '503': { description: 'Draining' } } }
    },
    '/api/csp-report': {
      post: { summary: 'Receive browser Content-Security-Policy violation reports', tags: ['Operations'], responses: { '204': { description: 'Recorded' } } }
    },
    '/api/ops/client-error': {
      post: { summary: 'Receive anonymized frontend runtime error telemetry', tags: ['Operations'], responses: { '200': { description: 'Recorded' } } }
    },
    // Web Storefront Entry, Deep Links, SEO Feeds & PWA Assets
    '/': {
      get: { summary: 'Storefront SPA HTML entry with SSR meta tags', tags: ['Web & SEO'], responses: { '200': { description: 'HTML document' } } }
    },
    '/{*splat}': {
      get: { summary: 'SPA fallback route for client-side navigation', tags: ['Web & SEO'], responses: { '200': { description: 'HTML document' } } }
    },
    '/product': {
      get: { summary: 'Product deep-link query landing page', tags: ['Web & SEO'], responses: { '200': { description: 'HTML document' } } }
    },
    '/product/{slug}': {
      get: { summary: 'SEO product detail page with JSON-LD structured data', tags: ['Web & SEO'], parameters: [{ in: 'path', name: 'slug', required: true, schema: { type: 'string' } }], responses: { '200': { description: 'HTML document' } } }
    },
    '/p/{id}': {
      get: { summary: 'Short product share link redirect/render page', tags: ['Web & SEO'], parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }], responses: { '200': { description: 'HTML document' } } }
    },
    '/category/{slug}': {
      get: { summary: 'SEO category landing page with structured metadata', tags: ['Web & SEO'], parameters: [{ in: 'path', name: 'slug', required: true, schema: { type: 'string' } }], responses: { '200': { description: 'HTML document' } } }
    },
    '/robots.txt': {
      get: { summary: 'Dynamic search engine crawler rules', tags: ['Web & SEO'], responses: { '200': { description: 'Plain text robots.txt' } } }
    },
    '/sitemap.xml': {
      get: { summary: 'Dynamic XML sitemap of storefront categories and products', tags: ['Web & SEO'], responses: { '200': { description: 'XML sitemap' } } }
    },
    '/feeds/google-shopping.xml': {
      get: { summary: 'Google Merchant Center product catalog RSS feed', tags: ['Web & SEO'], responses: { '200': { description: 'XML product feed' } } }
    },
    '/llms.txt': {
      get: { summary: 'AI search discovery summary for storefront catalog', tags: ['Web & SEO'], responses: { '200': { description: 'Markdown summary' } } }
    },
    '/manifest.webmanifest': {
      get: { summary: 'Dynamic Progressive Web App manifest', tags: ['Web & SEO'], responses: { '200': { description: 'Web app manifest JSON' } } }
    },
    '/sw.js': {
      get: { summary: 'PWA service worker script', tags: ['Web & SEO'], responses: { '200': { description: 'JavaScript' } } }
    },
    '/theme-init.js': {
      get: { summary: 'No-flash dark/light theme bootstrap script', tags: ['Web & SEO'], responses: { '200': { description: 'JavaScript' } } }
    },
    '/favicon.ico': {
      get: { summary: 'Storefront favicon', tags: ['Web & SEO'], responses: { '200': { description: 'Icon bytes' } } }
    },
    '/brand-favicon.ico': {
      get: { summary: 'Dynamic branded storefront favicon', tags: ['Web & SEO'], responses: { '200': { description: 'Icon bytes' } } }
    }
  }
};
