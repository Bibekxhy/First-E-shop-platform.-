/**
 * Database Schema and Entity Relationship Definitions.
 * Details data structures, field validations, relationships, and persistence mappings.
 */

export interface SchemaField {
  name: string;
  type: string;
  description: string;
  required: boolean;
  indexed?: boolean;
  references?: string;
}

export interface EntitySchema {
  entityName: string;
  storageFile: string;
  cloudCollection?: string;
  description: string;
  primaryKey: string;
  fields: SchemaField[];
  relationships: Array<{
    type: 'one_to_many' | 'many_to_one' | 'one_to_one';
    targetEntity: string;
    foreignKey: string;
    description: string;
  }>;
}

export const SYSTEM_SCHEMAS: EntitySchema[] = [
  {
    entityName: 'StoreSettings',
    storageFile: 'data/store.json (settings key)',
    cloudCollection: 'meta',
    description: 'Boutique configuration, branding, delivery contacts, active discounts, and sale rules.',
    primaryKey: 'shopName',
    fields: [
      { name: 'shopName', type: 'string', description: 'Store commercial name', required: true },
      { name: 'shopNameColor', type: 'string', description: 'Hex color for store title in header', required: false },
      { name: 'shopNameFont', type: 'string', description: 'Selected font family preset', required: false },
      { name: 'shopLogo', type: 'string', description: 'URL or base64 data of boutique logo', required: false },
      { name: 'phone', type: 'string', description: 'Store primary telephone number', required: true },
      { name: 'whatsapp', type: 'string', description: 'Store WhatsApp order number', required: true },
      { name: 'email', type: 'string', description: 'Store contact and notification email', required: true },
      { name: 'location', type: 'string', description: 'Physical store address in Nepal', required: true },
      { name: 'isDiscountActive', type: 'boolean', description: 'Flag enabling storewide percentage discount', required: true },
      { name: 'discountPercent', type: 'number', description: 'Percentage off for storewide discount', required: false },
      { name: 'categorySale', type: 'object', description: 'Active category promotion configuration', required: false },
      { name: 'activeHomeThemeId', type: 'string', description: 'Selected welcome background theme ID', required: false },
      { name: 'driverPhones', type: 'string[]', description: 'List of registered delivery driver mobile numbers', required: true },
      { name: 'defaultDeliveryPhone', type: 'string', description: 'Default starred driver phone for WhatsApp dispatch', required: false }
    ],
    relationships: []
  },
  {
    entityName: 'ProductGroup',
    storageFile: 'data/store.json (groups key)',
    cloudCollection: 'groups',
    description: 'Clothing collection group holding one or more related product items/variants.',
    primaryKey: 'id',
    fields: [
      { name: 'id', type: 'string', description: 'Unique group identifier', required: true, indexed: true },
      { name: 'name', type: 'string', description: 'Collection or group title', required: true },
      { name: 'category', type: 'string', description: 'Main apparel category ID', required: true },
      { name: 'subcategory', type: 'string', description: 'Subcategory identifier', required: false },
      { name: 'gender', type: 'string', description: 'Target gender ("men" | "women" | "kids")', required: true },
      { name: 'items', type: 'ProductItem[]', description: 'Array of member products/variants', required: true }
    ],
    relationships: [
      {
        type: 'one_to_many',
        targetEntity: 'ProductItem',
        foreignKey: 'groupId',
        description: 'A ProductGroup contains multiple ProductItems sharing the category or style.'
      }
    ]
  },
  {
    entityName: 'ProductItem',
    storageFile: 'data/store.json (nested in groups.items)',
    cloudCollection: 'groups',
    description: 'Individual garment or accessory product with pricing, photos, sizes, and unique code.',
    primaryKey: 'id',
    fields: [
      { name: 'id', type: 'string', description: 'Unique item identifier', required: true, indexed: true },
      { name: 'productCode', type: 'string', description: 'Unique, immutable short alphanumeric product code (e.g. A3F82)', required: true, indexed: true },
      { name: 'name', type: 'string', description: 'Product title', required: true },
      { name: 'price', type: 'number', description: 'Standard price in NPR', required: true },
      { name: 'salePrice', type: 'number', description: 'Promotional sale price if discounted', required: false },
      { name: 'description', type: 'string', description: 'Fabric, fit, and style description', required: false },
      { name: 'imageUrl', type: 'string', description: 'Primary display photo URL (/api/img/...)', required: true },
      { name: 'images', type: 'string[]', description: 'Carousel photo gallery URLs', required: true },
      { name: 'availableSizes', type: 'string[]', description: 'Supported sizes (e.g. ["M", "L", "XL"])', required: true },
      { name: 'category', type: 'string', description: 'Apparel category', required: false },
      { name: 'subcategory', type: 'string', description: 'Apparel subcategory', required: false },
      { name: 'gender', type: 'string', description: 'Gender classification', required: false }
    ],
    relationships: [
      {
        type: 'many_to_one',
        targetEntity: 'ProductGroup',
        foreignKey: 'id',
        description: 'Each ProductItem belongs to a parent ProductGroup.'
      }
    ]
  },
  {
    entityName: 'CustomerOrder',
    storageFile: 'data/customers_orders.json (orders key)',
    cloudCollection: 'orders',
    description: 'Customer order placed in the shop, tracking customer details, items, token passkeys, and fulfillment state.',
    primaryKey: 'id',
    fields: [
      { name: 'id', type: 'string', description: 'Unique order ID (ord-...)', required: true, indexed: true },
      { name: 'orderNumber', type: 'number', description: 'Sequential human-friendly order counter', required: true },
      { name: 'customerName', type: 'string', description: 'Recipient customer name', required: true },
      { name: 'customerPhone', type: 'string', description: 'Customer telephone number in Nepal', required: true, indexed: true },
      { name: 'customerNumber', type: 'string', description: 'Customer account ID (C...)', required: false },
      { name: 'address', type: 'string', description: 'Full delivery location (district, municipality, ward, place)', required: true },
      { name: 'status', type: 'string', description: '"pending" | "accepted" | "out_for_delivery" | "completed" | "cancelled" | "rejected" | "returned"', required: true, indexed: true },
      { name: 'packing', type: 'boolean', description: 'True while an accepted order is being packed', required: false },
      { name: 'packingAt', type: 'string', description: 'ISO timestamp when marked as packing', required: false },
      { name: 'deliveredAt', type: 'string', description: 'ISO timestamp when delivery completed', required: false },
      { name: 'rejectReason', type: 'string', description: 'Optional rejection reason (e.g. "out_of_stock")', required: false },
      { name: 'driverId', type: 'string', description: 'Assigned delivery driver account ID', required: false },
      { name: 'items', type: 'OrderItem[]', description: 'List of purchased items', required: true },
      { name: 'createdAt', type: 'string', description: 'ISO timestamp of placement', required: true },
      { name: 'updatedAt', type: 'string', description: 'ISO timestamp of last update', required: false },
      { name: 'driverPhone', type: 'string', description: 'Assigned driver mobile number', required: false }
    ],
    relationships: [
      {
        type: 'many_to_one',
        targetEntity: 'CustomerProfile',
        foreignKey: 'customerPhone',
        description: 'Orders are linked to CustomerProfiles by normalized phone number.'
      }
    ]
  },
  {
    entityName: 'CustomerProfile',
    storageFile: 'data/customers_orders.json (customers key)',
    cloudCollection: 'customers',
    description: 'Registered customer identity holding delivery address and contact information.',
    primaryKey: 'customerNumber',
    fields: [
      { name: 'customerNumber', type: 'string', description: 'Unique customer identifier (e.g. C1001)', required: true, indexed: true },
      { name: 'username', type: 'string', description: 'Customer login handle', required: false },
      { name: 'phone', type: 'string', description: 'Customer phone number in Nepal', required: true, indexed: true },
      { name: 'name', type: 'string', description: 'Customer full name', required: true },
      { name: 'district', type: 'string', description: 'District in Nepal (e.g. Kathmandu, Lalitpur, Pokhara)', required: true },
      { name: 'municipality', type: 'string', description: 'Local municipality / ward', required: true },
      { name: 'wardNo', type: 'string', description: 'Ward number', required: false },
      { name: 'place', type: 'string', description: 'Specific neighborhood, landmark, or street name', required: true },
      { name: 'createdAt', type: 'string', description: 'ISO timestamp of registration', required: true }
    ],
    relationships: [
      {
        type: 'one_to_many',
        targetEntity: 'CustomerOrder',
        foreignKey: 'customerPhone',
        description: 'A customer can place multiple orders over time.'
      }
    ]
  },
  {
    entityName: 'TrashEntry',
    storageFile: 'data/trash.json',
    cloudCollection: 'trash',
    description: 'Recycle bin entry preserving deleted products, groups, or whole catalogs for safe zero-loss recovery.',
    primaryKey: 'id',
    fields: [
      { name: 'id', type: 'string', description: 'Unique trash entry ID', required: true, indexed: true },
      { name: 'kind', type: 'string', description: '"product" | "group" | "catalog"', required: true },
      { name: 'name', type: 'string', description: 'Title of deleted item', required: true },
      { name: 'count', type: 'number', description: 'Count of products contained', required: true },
      { name: 'deletedAt', type: 'string', description: 'ISO timestamp of deletion', required: true },
      { name: 'deletedBy', type: 'string', description: 'Who deleted it (e.g. "owner")', required: true },
      { name: 'state', type: 'string', description: '"deleted" (waiting) | "recovered" | "purged"', required: true, indexed: true },
      { name: 'payload', type: 'object', description: 'Full original product or group JSON payload', required: false },
      { name: 'cloud', type: 'boolean', description: 'True once synchronized with cloud mirror', required: false }
    ],
    relationships: []
  }
];
