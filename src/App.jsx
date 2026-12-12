import { useEffect, useRef, lazy, Suspense } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { CartProvider } from './context/CartContext';
import { DialogProvider } from './context/DialogContext';
import { ThemeProvider } from './context/ThemeContext';
import { NotificationProvider } from './context/NotificationContext';
import { RestaurantProvider } from './context/RestaurantContext';
import { RiderProvider } from './context/RiderContext';
import { AdminProvider } from './context/AdminContext';
import { FavoritesProvider } from './context/FavoritesContext';
import { useRestaurant } from './context/RestaurantContext';
import { useRider } from './context/RiderContext';
import { useAdmin } from './context/AdminContext';
import CustomerLayout from './components/CustomerLayout';
import Splash from './components/Splash';
import { NotificationFeedProvider } from './context/NotificationFeed';
import { request } from './services/api';
import { restaurantRequest } from './context/RestaurantContext';
import { riderRequest } from './context/RiderContext';

// Pages load on demand so the first visit downloads only what it shows;
// the restaurant, rider and admin portals never load for customers.
const RestaurantLayout = lazy(() => import('./components/RestaurantLayout'));
const RiderLayout = lazy(() => import('./components/RiderLayout'));
const AdminLayout = lazy(() => import('./components/AdminLayout'));
const Home = lazy(() => import('./pages/Home'));
const FoodDetail = lazy(() => import('./pages/FoodDetail'));
const Restaurants = lazy(() => import('./pages/Restaurants'));
const Restaurant = lazy(() => import('./pages/Restaurant'));
const Cart = lazy(() => import('./pages/Cart'));
const Checkout = lazy(() => import('./pages/Checkout'));
const OrderConfirmation = lazy(() => import('./pages/OrderConfirmation'));
const OrderReceipt = lazy(() => import('./pages/OrderReceipt'));
const OrderTracking = lazy(() => import('./pages/OrderTracking'));
const Profile = lazy(() => import('./pages/Profile'));
const Login = lazy(() => import('./pages/Login'));
const Register = lazy(() => import('./pages/Register'));
const ForgotPassword = lazy(() => import('./pages/ForgotPassword'));
const ResetPassword = lazy(() => import('./pages/ResetPassword'));
const Welcome = lazy(() => import('./pages/Welcome'));
const Legal = lazy(() => import('./pages/Legal'));
const Favorites = lazy(() => import('./pages/Favorites'));
const Addresses = lazy(() => import('./pages/Addresses'));
const Messages = lazy(() => import('./pages/Messages'));
const Settings = lazy(() => import('./pages/Settings'));
const ChangePassword = lazy(() => import('./pages/ChangePassword'));
const NotFound = lazy(() => import('./pages/NotFound'));
const Notifications = lazy(() => import('./pages/Notifications'));
const CustomerService = lazy(() => import('./pages/CustomerService'));
const AccountUpgrade = lazy(() => import('./pages/AccountUpgrade'));
const RestaurantOwnerApplication = lazy(() => import('./pages/RestaurantOwnerApplication'));
const RiderApplication = lazy(() => import('./pages/RiderApplication'));
const RestaurantLogin = lazy(() => import('./pages/restaurant/RestaurantLogin'));
const RestaurantDashboard = lazy(() => import('./pages/restaurant/RestaurantDashboard'));
const RestaurantOrders = lazy(() => import('./pages/restaurant/RestaurantOrders'));
const RestaurantMessages = lazy(() => import('./pages/restaurant/RestaurantMessages'));
const RestaurantMenu = lazy(() => import('./pages/restaurant/RestaurantMenu'));
const RestaurantReports = lazy(() => import('./pages/restaurant/RestaurantReports'));
const RestaurantIssues = lazy(() => import('./pages/restaurant/RestaurantIssues'));
const RestaurantSettings = lazy(() => import('./pages/restaurant/RestaurantSettings'));
const RiderLogin = lazy(() => import('./pages/rider/RiderLogin'));
const RiderDashboard = lazy(() => import('./pages/rider/RiderDashboard'));
const RiderDelivery = lazy(() => import('./pages/rider/RiderDelivery'));
const RiderEarnings = lazy(() => import('./pages/rider/RiderEarnings'));
const RiderHistory = lazy(() => import('./pages/rider/RiderHistory'));
const RestaurantRiderPay = lazy(() => import('./pages/restaurant/RestaurantRiderPay'));
const AdminRiderPay = lazy(() => import('./pages/admin/AdminRiderPay'));
const AdminLogin = lazy(() => import('./pages/admin/AdminLogin'));
const AdminDashboard = lazy(() => import('./pages/admin/AdminDashboard'));
const AdminUsers = lazy(() => import('./pages/admin/AdminUsers'));
const AdminRestaurants = lazy(() => import('./pages/admin/AdminRestaurants'));
const AdminRiders = lazy(() => import('./pages/admin/AdminRiders'));
const AdminIssues = lazy(() => import('./pages/admin/AdminIssues'));
const AdminPromos = lazy(() => import('./pages/admin/AdminPromos'));
const AdminApplications = lazy(() => import('./pages/admin/AdminApplications'));

// Shown while a page's code downloads
const PageFallback = () => <div className="min-h-screen" />;

function RequireCustomer({ children }) {
  const { isAuthenticated, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return <div className="min-h-screen glass-dark" />;
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }

  return children;
}

// Login/register screens: someone already signed in is sent on instead of
// seeing a login form (e.g. pressing Back after logging in).
// Decided once, when the page opens — signing in on the page itself is left to
// the page's own redirect.
function GuestOnly({ children, isAuthed, loading, to }) {
  const location = useLocation();
  const authedOnOpen = useRef(null);
  if (loading) return <div className="min-h-screen" />;
  if (authedOnOpen.current === null) authedOnOpen.current = isAuthed;
  if (authedOnOpen.current) return <Navigate to={location.state?.from || to} replace />;
  return children;
}

function CustomerGuest({ children }) {
  const { isAuthenticated, loading } = useAuth();
  return <GuestOnly isAuthed={isAuthenticated} loading={loading} to="/">{children}</GuestOnly>;
}
function OwnerGuest({ children }) {
  const { restaurant, isLoading } = useRestaurant();
  return <GuestOnly isAuthed={!!restaurant} loading={isLoading} to="/owner/dashboard">{children}</GuestOnly>;
}
function RiderGuest({ children }) {
  const { rider, isLoading } = useRider();
  return <GuestOnly isAuthed={!!rider} loading={isLoading} to="/rider/dashboard">{children}</GuestOnly>;
}
function AdminGuest({ children }) {
  const { admin, isLoading } = useAdmin();
  return <GuestOnly isAuthed={!!admin} loading={isLoading} to="/admin/dashboard">{children}</GuestOnly>;
}

// Server notifications for each part of the app (enabled only while signed in there)
function CustomerFeed({ children }) {
  const { isAuthenticated } = useAuth();
  return <NotificationFeedProvider request={request} audience="customer" enabled={isAuthenticated}>{children}</NotificationFeedProvider>;
}
function OwnerFeed({ children }) {
  const { restaurant } = useRestaurant();
  return <NotificationFeedProvider request={restaurantRequest} audience="restaurant" enabled={!!restaurant}>{children}</NotificationFeedProvider>;
}
function RiderFeed({ children }) {
  const { rider } = useRider();
  return <NotificationFeedProvider request={riderRequest} audience="rider" enabled={!!rider}>{children}</NotificationFeedProvider>;
}

// A tapped phone notification while the app is already open: go to its page
function PushNavigator() {
  const navigate = useNavigate();
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const base = import.meta.env.BASE_URL.replace(/\/$/, '');
    const onMsg = (e) => {
      if (e.data?.type !== 'kkg-open' || !e.data.url) return;
      const u = new URL(e.data.url);
      if (u.origin !== window.location.origin) return;
      const path = u.pathname.startsWith(base) ? u.pathname.slice(base.length) || '/' : u.pathname;
      navigate(path + u.search);
      e.ports?.[0]?.postMessage('ok'); // tell the service worker we handled it
    };
    navigator.serviceWorker.addEventListener('message', onMsg);
    return () => navigator.serviceWorker.removeEventListener('message', onMsg);
  }, [navigate]);
  return null;
}

function App() {
  return (
    <ThemeProvider>
    <NotificationProvider>
    <DialogProvider>
      <AuthProvider>
        <CartProvider>
          <FavoritesProvider>
          <RestaurantProvider>
            <RiderProvider>
              <AdminProvider>
                <Router basename={import.meta.env.BASE_URL.replace(/\/$/, '')}>
                  <Splash />
                  <PushNavigator />
                  <Suspense fallback={<PageFallback />}>
                  <Routes>
                  {/* Welcome Route */}
                  <Route path="/welcome" element={<Welcome />} />
                  <Route path="/terms" element={<Legal kind="terms" />} />
                  <Route path="/privacy" element={<Legal kind="privacy" />} />

                  {/* Auth Routes (No Header/Footer) */}
                  <Route path="/login" element={<CustomerGuest><Login /></CustomerGuest>} />
                  <Route path="/register" element={<CustomerGuest><Register /></CustomerGuest>} />
                  <Route path="/forgot-password" element={<ForgotPassword />} />
                  <Route path="/reset-password" element={<ResetPassword />} />

                  {/* Cart Route (No Header/Footer/BottomNav) */}
                  <Route path="/cart" element={<RequireCustomer><Cart /></RequireCustomer>} />

                  {/* Checkout Route (No Header/Footer/BottomNav) */}
                  <Route path="/checkout" element={<RequireCustomer><Checkout /></RequireCustomer>} />

                  {/* Food Detail Route (Full Screen) - MUST BE BEFORE CATCH-ALL */}
                  <Route path="/food/:id" element={<RequireCustomer><FoodDetail /></RequireCustomer>} />

                  {/* Customer Routes with Layout */}
                  <Route path="/" element={<RequireCustomer><CustomerFeed><CustomerLayout /></CustomerFeed></RequireCustomer>}>
                    <Route index element={<Home />} />
                    <Route path="search" element={<Navigate to="/restaurants" replace />} />
                    <Route path="restaurants" element={<Restaurants />} />
                    <Route path="restaurant/:id" element={<Restaurant />} />
                    <Route path="order-confirmation/:orderId" element={<OrderConfirmation />} />
                    <Route path="order-receipt/:orderId" element={<OrderReceipt />} />
                    <Route path="orders" element={<OrderTracking />} />
                    <Route path="profile" element={<Profile />} />
                    <Route path="favorites" element={<Favorites />} />
                    <Route path="addresses" element={<Addresses />} />
                    <Route path="messages" element={<Messages />} />
                    <Route path="settings" element={<Settings />} />
                    <Route path="change-password" element={<ChangePassword />} />
                    <Route path="notifications" element={<Notifications />} />
                    <Route path="customer-service" element={<CustomerService />} />
                    <Route path="upgrade" element={<AccountUpgrade />} />
                    <Route path="apply/restaurant-owner" element={<RestaurantOwnerApplication />} />
                    <Route path="apply/rider" element={<RiderApplication />} />
                    <Route path="*" element={<NotFound />} />
                  </Route>

                  {/* Restaurant Owner Portal Routes */}
                  <Route path="/owner/login" element={<OwnerGuest><RestaurantLogin /></OwnerGuest>} />
                  <Route
                    path="/owner/*"
                    element={
                      <OwnerFeed>
                      <RestaurantLayout>
                        <Suspense fallback={<PageFallback />}>
                        <Routes>
                          <Route path="notifications" element={<Notifications />} />
                          <Route path="dashboard" element={<RestaurantDashboard />} />
                          <Route path="orders" element={<RestaurantOrders />} />
                          <Route path="issues" element={<RestaurantIssues />} />
                          <Route path="messages" element={<RestaurantMessages />} />
                          <Route path="menu" element={<RestaurantMenu />} />
                          <Route path="reports" element={<RestaurantReports />} />
                          <Route path="rider-pay" element={<RestaurantRiderPay />} />
                          <Route path="settings" element={<RestaurantSettings />} />
                          <Route index element={<Navigate to="dashboard" replace />} />
                          <Route path="*" element={<NotFound homePath="/owner/dashboard" homeLabel="Dashboard" />} />
                        </Routes>
                        </Suspense>
                      </RestaurantLayout>
                      </OwnerFeed>
                    }
                  />

                  {/* Rider Routes */}
                  <Route path="/rider/login" element={<RiderGuest><RiderLogin /></RiderGuest>} />
                  <Route
                    path="/rider/*"
                    element={
                      <RiderFeed>
                      <RiderLayout>
                        <Suspense fallback={<PageFallback />}>
                        <Routes>
                          <Route path="notifications" element={<Notifications />} />
                          <Route path="dashboard" element={<RiderDashboard />} />
                          <Route path="delivery/:orderId" element={<RiderDelivery />} />
                          <Route path="earnings" element={<RiderEarnings />} />
                          <Route path="history" element={<RiderHistory />} />
                          <Route index element={<Navigate to="dashboard" replace />} />
                          <Route path="*" element={<NotFound homePath="/rider/dashboard" homeLabel="Dashboard" />} />
                        </Routes>
                        </Suspense>
                      </RiderLayout>
                      </RiderFeed>
                    }
                  />

                  {/* Admin Routes */}
                  <Route path="/admin/login" element={<AdminGuest><AdminLogin /></AdminGuest>} />
                  <Route
                    path="/admin/*"
                    element={
                      <AdminLayout>
                        <Suspense fallback={<PageFallback />}>
                        <Routes>
                          <Route path="dashboard" element={<AdminDashboard />} />
                          <Route path="users" element={<AdminUsers />} />
                          <Route path="restaurants" element={<AdminRestaurants />} />
                          <Route path="riders" element={<AdminRiders />} />
                          <Route path="issues" element={<AdminIssues />} />
                          <Route path="rider-pay" element={<AdminRiderPay />} />
                          <Route path="promos" element={<AdminPromos />} />
                          <Route path="applications" element={<AdminApplications />} />
                          <Route index element={<Navigate to="dashboard" replace />} />
                          <Route path="*" element={<NotFound homePath="/admin/dashboard" homeLabel="Dashboard" />} />
                        </Routes>
                        </Suspense>
                      </AdminLayout>
                    }
                  />
                </Routes>
                  </Suspense>
              </Router>
              </AdminProvider>
            </RiderProvider>
          </RestaurantProvider>
          </FavoritesProvider>
        </CartProvider>
      </AuthProvider>
    </DialogProvider>
    </NotificationProvider>
    </ThemeProvider>
  );
}

export default App;
