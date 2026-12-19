import { ShieldCheck, ArrowRight, Receipt, Utensils, MessageSquare } from 'lucide-react';
import { useState } from 'react';
import { signInWithGoogle } from '../lib/firebase';

export function SignInView() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSignIn = async () => {
    setLoading(true);
    setError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      console.error('Sign in failed:', err);
      setError('Could not complete Google sign-in. Please allow the popup and try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4 sm:p-8">
      <div className="w-full max-w-5xl bg-white border border-slate-200 rounded-2xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch">
        <div className="lg:col-span-6 p-8 sm:p-10 lg:p-12 flex flex-col justify-between">
          <div>
            <p className="text-sm font-medium text-teal-700 mb-3">Home Saver Agent</p>
            <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-slate-900 leading-tight mb-4">
              Bills, subscriptions, and kitchen stock in one calm place.
            </h1>
            <p className="text-slate-600 text-base leading-relaxed mb-8">
              Built for urban households in India. Never miss a due date, spot unused subscriptions,
              and turn expiring groceries into simple home meals.
            </p>

            <div className="space-y-4 mb-8 border-t border-slate-100 pt-6">
              <div className="flex items-start gap-3">
                <Receipt className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-slate-900">Bills &amp; Subscriptions</p>
                  <p className="text-sm text-slate-600">Paste SMS or email alerts, track due dates, and catch duplicate or unused plans.</p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Utensils className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-slate-900">Kitchen &amp; Groceries</p>
                  <p className="text-sm text-slate-600">Paste Blinkit, Zepto, BigBasket, or Instamart orders, scan bills, and plan one weekly order.</p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <MessageSquare className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-slate-900">One AI Household Agent</p>
                  <p className="text-sm text-slate-600">Ask what is due this week, what to cook tonight, or whether a delivery pass pays off.</p>
                </div>
              </div>
            </div>
          </div>

          <div>
            {error && (
              <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-700">
                {error}
              </div>
            )}

            <button
              onClick={handleSignIn}
              disabled={loading}
              className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white font-medium text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <span>{loading ? 'Signing in...' : 'Continue with Google'}</span>
              {!loading && <ArrowRight className="w-4 h-4" />}
            </button>

            <div className="mt-4 flex items-start gap-2 text-xs text-slate-500">
              <ShieldCheck className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
              <span>
                Never asks for card numbers, CVV, OTP, or UPI PIN. Your household starts with sample Indian data so you can explore right away.
              </span>
            </div>
          </div>
        </div>

        <div className="lg:col-span-6 relative min-h-[260px] lg:min-h-full bg-slate-200">
          <img
            src="/src/assets/images/home_saver_signin_hero_1797656225106.jpg"
            alt="Bright Indian apartment kitchen counter with fresh milk, herbs, tomatoes, and tidy desk"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover lg:absolute lg:inset-0"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/75 via-slate-950/20 to-transparent flex flex-col justify-end p-6 sm:p-8 text-white">
            <p className="text-xs font-medium tracking-wide text-slate-200 mb-1">INR · DD-MM-YYYY · Asia/Kolkata</p>
            <p className="text-lg font-medium max-w-sm leading-snug">
              Tracks and reminds only — never makes payments, places orders, or cancels plans on your behalf.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
