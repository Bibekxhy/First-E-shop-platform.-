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
      get: { summary: 'List customer problem reports', security: [{ BearerAuth: [] }, { IntegrationKeyAuth: [] }, { SessionCookie: [] }], responses: { '200': { description: 'Reports' } } }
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
    }
  }
};
