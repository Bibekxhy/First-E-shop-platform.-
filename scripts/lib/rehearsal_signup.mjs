// Sign-up for the rehearsal scripts. A customer account now needs a PIN and an e-mail address. The rehearsal servers have no mail server,
// so asking for the code fails on purpose, and that failure is what lets the sign-up continue with "skip the check" (same as scripts/test_ops.mjs).
// `call(method, path, body, token)` is the rehearsal's own helper. Customers made here sign in with PIN 4827.
export const PIN = '4827';
export async function signup(call, profile, pin = PIN) {
  const email = `${String(profile.phone).replace(/\D/g, '')}@example.test`;
  await call('POST', '/api/customers/email-code', { purpose: 'signup', email });
  return call('POST', '/api/customers/register', { profile, pin, email, skipVerify: true });
}

// A fresh server has no catalog yet: publish a small one so the rehearsal has something to work with.
export async function ensureCatalog(call, ownerToken, png = '') {
  let r = await call('GET', '/api/sync?gv=-5', null, ownerToken);
  if (!r.j?.groups || r.j.groups.length < 2) {
    const groups = [
      { id: 'rg1', name: 'Rehearsal Shirts', category: 'shirt', gender: 'men', items: [{ id: 'rp1', name: 'Blue Shirt', price: 999, category: 'shirt', gender: 'men', imageUrl: png, images: png ? [png] : [] }, { id: 'rp2', name: 'White Shirt', price: 899, category: 'shirt', gender: 'men', imageUrl: png, images: png ? [png] : [] }] },
      { id: 'rg2', name: 'Rehearsal Shoes', category: 'shoes', gender: 'men', items: [{ id: 'rp3', name: 'Runner Shoe', price: 2499, category: 'shoes', gender: 'men', imageUrl: png, images: png ? [png] : [] }] }
    ];
    await call('PUT', '/api/groups', { groups }, ownerToken);
    r = await call('GET', '/api/sync?gv=-5', null, ownerToken);
  }
  return r;
}
