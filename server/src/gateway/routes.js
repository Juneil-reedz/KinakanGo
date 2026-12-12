// The gateway's route table: every service the API offers, the path it lives
// under, and who may reach it.
//
//   public  anyone; the service has no signed-in routes
//   mixed   anyone may reach it; the service checks sign-in and role per route
//   user    only signed-in callers; the gateway refuses others with 401
//   roles   (list) only signed-in callers with one of these roles, else 403
//
// Rate limits: `limit: false` leaves a service out of the gateway-wide limit
// (images: one page can show dozens). Services also keep their own stricter
// limits, such as on login and password reset in routes/auth.js.
module.exports = [
  { path: '/auth',          service: 'auth',          access: 'mixed',  router: require('../routes/auth') },
  { path: '/users',         service: 'users',         access: 'user',   router: require('../routes/users') },
  { path: '/restaurants',   service: 'restaurants',   access: 'mixed',  router: require('../routes/restaurants') },
  { path: '/orders',        service: 'orders',        access: 'user',   router: require('../routes/orders') },
  { path: '/applications',  service: 'applications',  access: 'user',   router: require('../routes/applications') },
  { path: '/issues',        service: 'issues',        access: 'user',   router: require('../routes/issues') },
  { path: '/store-credit',  service: 'store-credit',  access: 'user',   router: require('../routes/storeCredit') },
  { path: '/promos',        service: 'promos',        access: 'mixed',  router: require('../routes/promos') },
  { path: '/menu',          service: 'menu',          access: 'public', router: require('../routes/menu') },
  { path: '/upgrades',      service: 'upgrades',      access: 'user',   router: require('../routes/upgrades') },
  { path: '/riders',        service: 'riders',        access: 'user',   router: require('../routes/riders') },
  { path: '/favorites',     service: 'favorites',     access: 'user',   router: require('../routes/favorites') },
  { path: '/messages',      service: 'messages',      access: 'user',   router: require('../routes/messages') },
  { path: '/images',        service: 'images',        access: 'public', router: require('../routes/images'), limit: false },
  { path: '/addresses',     service: 'addresses',     access: 'user',   router: require('../routes/addresses') },
  { path: '/notifications', service: 'notifications', access: 'user',   router: require('../routes/notifications') },
  { path: '/tracking',      service: 'tracking',      access: 'user',   router: require('../routes/tracking') },
  { path: '/search',        service: 'search',        access: 'public', router: require('../routes/search') },
  { path: '/rider-pay',     service: 'rider-pay',     access: 'user',   router: require('../routes/riderPay') },
];
