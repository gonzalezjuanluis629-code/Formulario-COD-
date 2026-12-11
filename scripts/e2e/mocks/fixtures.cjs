/** Catálogo falso de la tienda demo-test.myshopify.com (lo comparten la semilla, los mocks y la prueba). */
module.exports = {
  PRODUCT_ID: '8123456789012',
  PRODUCT_GID: 'gid://shopify/Product/8123456789012',
  VARIANT_ID: '45123456789012',
  VARIANT_GID: 'gid://shopify/ProductVariant/45123456789012',
  PRODUCT_HANDLE: 'camisa-e2e',
  PRODUCT_TITLE: 'Camisa Demo E2E',
  VARIANT_TITLE: 'M / Azul',
  PRICE: '1450.00',
  PRICE_CENTS: 145000,
  SHIPPING_CENTS: 15000,
  COLLECTION_GID: 'gid://shopify/Collection/600000000001',
  IMAGE: 'https://cdn.shopify.com/s/files/1/0000/0001/products/camisa-e2e.jpg',
  /** Otros productos de la tienda (los extras del formulario: bump, upsell, downsell). */
  EXTRA_VARIANTS: {
    'gid://shopify/ProductVariant/46000000000001': { product: 'gid://shopify/Product/8200000000001', title: 'Garantía extendida', price: '300.00' },
    'gid://shopify/ProductVariant/46000000000002': { product: 'gid://shopify/Product/8200000000002', title: 'Pack premium', price: '900.00' },
    'gid://shopify/ProductVariant/46000000000003': { product: 'gid://shopify/Product/8200000000003', title: 'Pack básico', price: '500.00' },
    'gid://shopify/ProductVariant/46000000000004': { product: 'gid://shopify/Product/8200000000004', title: 'Funda', price: '200.00' },
    'gid://shopify/ProductVariant/46000000000005': { product: 'gid://shopify/Product/8200000000005', title: 'Llavero', price: '150.00' },
  },
};
