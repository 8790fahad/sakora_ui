import React, { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "react-query";
import { useSelector } from "react-redux";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Check, ChevronDown, Download, FileText, QrCode } from "lucide-react";
import toast from "react-hot-toast";
import api from "../../services/api";
import { selectUser } from "../../store/slices/authSlice";
import { openSquadCheckout } from "../../utils/squadCheckout";
import { BILLING_MONTHS, billingMonths } from "../../utils/billingNext";
import { hasActivePlan } from "../../utils/planAccess";
import { downloadInvoice, downloadReceipt, invoicePaymentQr } from "./downloadInvoice";

const EMPTY_PLANS = [];
const FALLBACK_TERMS = BILLING_MONTHS.map((months) => ({
  months,
  label: `${months} ${months === 1 ? "month" : "months"}`,
  bestValue: months === 48,
}));

const money = (amount) => `₦${Number(amount || 0).toLocaleString()}`;

const PeriodSelect = ({ terms, months, onChange }) => {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const current = terms.find((term) => term.months === months) || terms[0];

  useEffect(() => {
    const close = (event) => {
      if (!ref.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className={`flex w-full items-center justify-between rounded-xl border px-4 py-3 text-left font-medium ${
          open ? "border-teal-500 ring-2 ring-teal-100" : "border-slate-200"
        }`}
      >
        <span>{current?.label}</span>
        <ChevronDown className={`h-4 w-4 text-slate-500 ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="absolute z-20 mt-2 w-full overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-lg">
          {terms.map((term) => (
            <button
              key={term.months}
              type="button"
              onClick={() => {
                onChange(term.months);
                setOpen(false);
              }}
              className={`flex w-full items-center justify-between px-4 py-2.5 text-left hover:bg-slate-50 ${
                term.months === months ? "bg-slate-50" : ""
              }`}
            >
              <span>{term.label}</span>
              {term.bestValue ? (
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">
                  Best value
                </span>
              ) : null}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

const BillingPage = () => {
  const queryClient = useQueryClient();
  const user = useSelector(selectUser);
  const canManage = user?.role === "owner" || user?.permissions?.includes("billing.manage");
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [focusedInvoice, setFocusedInvoice] = useState(params.get("invoice"));
  const [openQr, setOpenQr] = useState(null);
  const invoiceRef = useRef(null);
  const [checkingPayment, setCheckingPayment] = useState(false);
  const [coupon, setCoupon] = useState("");
  const [couponOpen, setCouponOpen] = useState(false);
  const [applied, setApplied] = useState(null);
  const [months, setMonths] = useState(() => billingMonths(params.get("months")));
  const [selectedKey, setSelectedKey] = useState(params.get("plan") || "growth");
  const checkedRef = useRef("");
  const summaryRef = useRef(null);
  const fromSignup = params.get("signup") === "1";
  const { data, isLoading } = useQuery("billing-plans", api.subscriptions.plans);
  const invoicesKey = ["billing-invoices", user?.businessId];
  const invoiceQuery = useQuery(invoicesKey, api.subscriptions.invoices, {
    enabled: Boolean(canManage),
    refetchOnMount: "always",
    refetchInterval: openQr ? 8000 : false,
    retry: false,
  });
  const invoices = invoiceQuery.data?.data || [];
  const { data: receiptData, refetch: refreshReceipts, isError: receiptError } = useQuery(
    ["billing-receipts", user?.businessId],
    api.subscriptions.receipts,
    { enabled: Boolean(canManage), refetchOnMount: "always", retry: false }
  );
  const receipts = receiptData?.data || [];
  const autoReceiptRef = useRef(null);
  const saveConfirmedReceipt = useCallback(async (reference) => {
    // QR polling and manual verification can observe the same settlement.
    if (!reference || autoReceiptRef.current === reference) return;
    autoReceiptRef.current = reference;
    const result = await refreshReceipts({ cancelRefetch: true });
    const receipt = result.data?.data?.find((item) => item.paymentReference === reference);
    if (result.isSuccess && receipt) {
      await downloadReceipt(receipt);
    } else {
      toast("Your payment is confirmed. Check Billing for your receipt.");
    }
  }, [refreshReceipts]);
  const qrPaid = openQr && invoices.some((item) => item.id === openQr.id && item.status === "paid");
  useEffect(() => {
    if (!qrPaid) return;
    saveConfirmedReceipt(openQr.reference);
    setOpenQr(null);
    queryClient.invalidateQueries("billing-plans");
    queryClient.invalidateQueries("settings");
    toast.success("Squad payment confirmed. Your invoice is paid.");
  }, [qrPaid, openQr, queryClient, saveConfirmedReceipt]);
  const hasFocusedInvoice = invoices.some((invoice) => invoice.id === focusedInvoice);
  useEffect(() => {
    if (hasFocusedInvoice) {
      invoiceRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [focusedInvoice, hasFocusedInvoice]);
  const plans = data?.data?.plans || EMPTY_PLANS;
  const terms = data?.data?.terms?.length ? data.data.terms : FALLBACK_TERMS;
  const current = data?.data?.current || {};
  const provider = data?.data?.provider || {};
  const planActive = hasActivePlan(current.plan, current.expiry);
  const selected = plans.find((plan) => plan.key === selectedKey) || plans[0];
  const quote = selected?.quotes?.find((item) => Number(item.months) === Number(months));
  const couponQuote =
    applied && applied.coupon === coupon.trim() &&
    Number(applied.months) === Number(months) && applied.plan === selected?.key
      ? applied
      : null;
  const couponNeedsApply = Boolean(coupon.trim() && !couponQuote);
  const due = couponQuote ? couponQuote.amount : quote?.amount;
  const savedInvoice = invoices.find((invoice) =>
    invoice.status === "unpaid" && invoice.plan === selected?.key &&
    invoice.months === months && invoice.amount === due && invoice.coupon === couponQuote?.coupon
  );

  const createInvoice = useMutation(api.subscriptions.createInvoice, {
    onSuccess: ({ data: invoice }) => {
      queryClient.setQueryData(invoicesKey, (previous) => ({
        data: [invoice, ...(previous?.data || []).filter((item) => item.id !== invoice.id)],
      }));
      setFocusedInvoice(invoice.id);
      queryClient.invalidateQueries(invoicesKey);
      toast.success("Invoice saved in Billing. No payment was taken.");
    },
  });

  const rememberPaidPlan = (paid) => {
    if (!paid?.plan || !paid?.expiry) return;
    queryClient.invalidateQueries(invoicesKey);
    queryClient.setQueryData("billing-plans", (previous) => {
      if (!previous?.data) return previous;
      return {
        ...previous,
        data: {
          ...previous.data,
          current: {
            ...previous.data.current,
            plan: paid.plan,
            expiry: paid.expiry,
            status: "active",
          },
        },
      };
    });
  };

  const callbackUrl = `${window.location.origin}/billing${fromSignup ? "?signup=1" : ""}`;
  const prepareQr = useMutation(
    async ({ invoice, pdf }) => {
      const response = await api.subscriptions.checkout({
        invoiceId: invoice.id,
        hosted: true,
        callbackUrl,
      });
      // Request a payment link only. Never launch checkout or auto-confirm a mock here.
      const qr = await invoicePaymentQr(response.data.payment);
      if (pdf) await downloadInvoice(invoice, qr);
      else setOpenQr({ id: invoice.id, ...qr });
    },
    {
      onError: (error) => {
        if (!error.status) toast.error(error.message || "Could not generate the payment code.");
      },
      onSettled: () => queryClient.invalidateQueries(invoicesKey),
    }
  );

  const checkout = useMutation(
    (order) =>
      api.subscriptions.checkout({
        ...order,
        callbackUrl,
      }),
    {
      onSuccess: async (response) => {
        if (response?.data?.activated) {
          rememberPaidPlan(response.data);
          toast.success("Coupon applied. Your plan is active.");
          queryClient.invalidateQueries("billing-plans");
          queryClient.invalidateQueries("settings");
          navigate("/dashboard", { replace: true });
          return;
        }
        const payment = response?.data?.payment;
        if (!payment) {
          toast.error("Squad did not return a checkout link");
          return;
        }
        if (payment.mock) {
          const verified = await api.subscriptions.verify({
            reference: payment.reference,
            mock: true,
          });
          rememberPaidPlan(verified?.data);
          toast.success("Subscription activated");
          queryClient.invalidateQueries("billing-plans");
          queryClient.invalidateQueries("settings");
          navigate("/dashboard", { replace: true });
          return;
        }
        if (payment.checkoutUrl) {
          window.location.assign(payment.checkoutUrl);
          return;
        }
        if (payment.publicKey) {
          const result = await openSquadCheckout({
            publicKey: payment.publicKey,
            email: payment.email,
            amount: payment.amount,
            currency: payment.currency || "NGN",
            transactionRef: payment.reference,
            customerName: payment.customerName,
            callbackUrl: `${window.location.origin}/billing?ref=${payment.reference}${fromSignup ? "&signup=1" : ""}`,
          });
          if (result.success) {
            await confirmPayment(payment.reference);
          } else if (result.closed) {
            toast("Payment was not completed");
          }
        }
      },
      onError: (error) => {
        if (error.status === 409) queryClient.invalidateQueries(invoicesKey);
        toast.error(error.message || "Could not start the payment");
      },
    }
  );

  const applyCoupon = useMutation(
    (period) =>
      api.subscriptions.quote({
        plan: selected.key,
        months: period,
        coupon: coupon.trim(),
      }),
    {
      onSuccess: (response) => {
        setApplied(response?.data || null);
        toast.success(
          response?.data?.amount === 0
            ? "Coupon covers the full term."
            : "Coupon applied."
        );
      },
      onError: () => {
        setApplied(null);
      },
    }
  );

  const cancel = useMutation(api.subscriptions.cancel, {
    onSuccess: () => {
      toast.success("Plan cancelled");
      queryClient.invalidateQueries("billing-plans");
      queryClient.invalidateQueries("settings");
    },
  });

  const confirmPayment = async (reference, mock = false) => {
    setCheckingPayment(true);
    try {
      const response = await api.subscriptions.verify({
        reference,
        mock,
      });
      if (response?.data?.pending) {
        toast("Payment is still pending. Finish it on Squad, then come back.");
        return;
      }
      toast.success(
        response?.data?.alreadyActive
          ? "This plan is already active"
          : "Squad payment confirmed"
      );
      rememberPaidPlan(response?.data);
      queryClient.invalidateQueries("billing-plans");
      queryClient.invalidateQueries("settings");
      if (!mock) await saveConfirmedReceipt(reference);
      navigate("/dashboard", { replace: true });
    } catch (error) {
      toast.error(error.message || "Could not confirm the Squad payment");
    } finally {
      setCheckingPayment(false);
    }
  };

  useEffect(() => {
    const ref =
      params.get("ref") ||
      params.get("transaction_ref") ||
      params.get("reference");
    if (!ref || checkedRef.current === ref) return;
    checkedRef.current = ref;
    confirmPayment(ref, params.get("mock") === "1");
    // confirmPayment identity changes each render; the ref guard runs this once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  useEffect(() => {
    if (!plans.length) return;
    if (!plans.some((plan) => plan.key === selectedKey)) {
      setSelectedKey(plans.find((plan) => plan.popular)?.key || plans[0].key);
    }
  }, [plans, selectedKey]);

  const choosePlan = (key) => {
    setSelectedKey(key);
    summaryRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const periodLabel = quote?.label || `${months} months`;
  const termMonths = BILLING_MONTHS.includes(Number(months)) ? Number(months) : 48;
  const order = { plan: selected?.key, months: termMonths, coupon: couponQuote?.coupon };
  const busy = checkout.isLoading || createInvoice.isLoading || prepareQr.isLoading ||
    checkingPayment || applyCoupon.isLoading;

  return (
    <div className="p-4 md:p-8">
      <h1 className="text-2xl font-bold">
        {planActive ? "Billing" : "Choose a plan"}
      </h1>
      <p className="text-slate-500 mb-6 max-w-2xl">
        {planActive
          ? "Renew or change your plan. "
          : "A plan is required before you can use Sakora. "}
        Starter is {money(4000)} a month, Growth is {money(12000)}, and Business is{" "}
        {money(20000)}. Pay for 1, 6, 12, 24, or 48 months. Discounts start at 12 months.
        {provider.configured
          ? ""
          : " Using local test checkout until Squad keys are added."}
      </p>

      {checkingPayment && (
        <div className="mb-4 bg-white border rounded-2xl p-4 text-sm text-slate-600">
          Confirming your Squad payment...
        </div>
      )}

      <div className="mb-6 bg-teal-50 border border-teal-100 rounded-2xl p-4">
        Current plan: <strong>{current.planName || "No plan"}</strong>
        {current.expiry && current.plan && current.plan !== "free" && (
          <span className="text-slate-500">
            {" "}
            · renews {new Date(current.expiry).toLocaleDateString()}
          </span>
        )}
        {current.plan && current.plan !== "free" && (
          <button
            type="button"
            onClick={() => cancel.mutate()}
            disabled={cancel.isLoading}
            className="block mt-3 text-sm text-slate-500 underline"
          >
            Cancel plan
          </button>
        )}
      </div>

      {canManage && invoiceQuery.isError && (
        <p className="mb-4 text-sm">
          Could not load invoices.{" "}
          <button type="button" className="text-teal-700 underline" onClick={() => invoiceQuery.refetch()}>
            Try again
          </button>
        </p>
      )}
      {canManage && invoices.length > 0 && (
        <section className="mb-6 overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <h2 className="flex items-center gap-2 px-5 py-4 text-lg font-semibold">
            <FileText className="h-5 w-5 text-teal-600" /> Subscription invoices
          </h2>
          {invoices.map((invoice) => {
            const unpaid = invoice.status === "unpaid";
            const focused = invoice.id === focusedInvoice;
            const qr = unpaid && openQr?.id === invoice.id ? openQr : null;
            const preparing = prepareQr.isLoading && prepareQr.variables?.invoice.id === invoice.id;
            const reference = qr?.reference || invoice.paymentReference;
            return (
              <div
                key={invoice.id}
                ref={focused ? invoiceRef : null}
                className={`flex flex-wrap items-center gap-4 border-t px-5 py-4 ${focused ? "bg-teal-50" : ""}`}
              >
                <div className="mr-auto">
                  <p className="font-medium">
                    {invoice.planName} · {invoice.months} {invoice.months === 1 ? "month" : "months"}
                    <span className={`ml-2 rounded-full px-2 py-1 text-xs font-semibold ${
                      unpaid ? "bg-amber-50 text-amber-800" : "bg-teal-100 text-teal-800"
                    }`}>
                      {unpaid ? "Unpaid" : "Paid"}
                    </span>
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    {invoice.number} · {new Date(invoice.createdAt).toLocaleDateString()}
                    {invoice.coupon && ` · Coupon ${invoice.coupon}`}
                  </p>
                </div>
                <strong>{money(invoice.amount)}</strong>
                <div className="flex flex-wrap items-center gap-4">
                  <button
                    type="button"
                    disabled={busy || (unpaid && isLoading)}
                    onClick={() => unpaid && provider.configured && !qr
                      ? prepareQr.mutate({ invoice, pdf: true })
                      : downloadInvoice(invoice, qr)}
                    className="flex items-center gap-1 text-sm font-semibold text-teal-700 disabled:opacity-60"
                  >
                    <Download className="h-4 w-4" />
                    {preparing && prepareQr.variables.pdf ? "Preparing..." : "Invoice PDF"}
                  </button>
                  {unpaid && provider.configured && (
                    <button
                      type="button"
                      aria-expanded={Boolean(qr)}
                      disabled={busy}
                      onClick={() => qr ? setOpenQr(null) : prepareQr.mutate({ invoice })}
                      className="flex items-center gap-1 text-sm font-semibold text-teal-700 disabled:opacity-60"
                    >
                      <QrCode className="h-4 w-4" />
                      {preparing && !prepareQr.variables.pdf ? "Preparing..." : qr ? "Hide QR" : "Show QR"}
                    </button>
                  )}
                  {unpaid && reference && !qr && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => confirmPayment(reference)}
                      className="text-sm font-semibold text-teal-700 disabled:opacity-60"
                    >
                      Check payment
                    </button>
                  )}
                  {unpaid && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => checkout.mutate({ invoiceId: invoice.id })}
                      className="rounded-xl bg-teal-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
                    >
                      {checkout.isLoading && checkout.variables?.invoiceId === invoice.id
                        ? "Opening..." : "Pay invoice"}
                    </button>
                  )}
                </div>
                {qr && (
                  <div className="flex w-full flex-col items-center gap-4 rounded-xl border border-teal-100 bg-white p-4 text-center sm:flex-row sm:text-left">
                    <img
                      src={qr.image}
                      alt={`Scan to pay ${money(invoice.amount)} with Squad`}
                      className="h-52 w-52 max-w-full object-contain"
                    />
                    <div>
                      <h3 className="text-lg font-semibold">Scan to pay {money(invoice.amount)} with Squad</h3>
                      <p className="mt-1 max-w-md text-sm text-slate-500">
                        Open your phone camera and scan this code, or{" "}
                        <a href={qr.url} target="_blank" rel="noopener noreferrer" className="text-teal-700 underline">
                          open Squad checkout
                        </a>. After paying, check the payment here.
                      </p>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => confirmPayment(reference)}
                        className="mt-4 rounded-xl border border-teal-600 px-4 py-2 text-sm font-semibold text-teal-700 disabled:opacity-60"
                      >
                        {checkingPayment ? "Checking..." : "Check payment"}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </section>
      )}

      {canManage && receiptError && (
        <p className="mb-4 text-sm">
          Could not load receipts.{" "}
          <button type="button" className="text-teal-700 underline" onClick={() => refreshReceipts()}>
            Try again
          </button>
        </p>
      )}
      {canManage && receipts.length > 0 && (
        <section className="mb-6 overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <h2 className="flex items-center gap-2 px-5 py-4 text-lg font-semibold">
            <Check className="h-5 w-5 text-teal-600" /> Payment receipts
          </h2>
          {receipts.map((receipt) => (
            <div key={receipt.number} className="flex flex-wrap items-center gap-4 border-t px-5 py-4">
              <div className="mr-auto">
                <p className="font-medium">
                  {receipt.planName} · {receipt.months} {receipt.months === 1 ? "month" : "months"}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {receipt.number} · Paid {new Date(receipt.paidAt).toLocaleDateString()}
                  {receipt.invoiceNumber && ` · ${receipt.invoiceNumber}`}
                </p>
              </div>
              <strong>{money(receipt.amount)}</strong>
              <button
                type="button"
                className="flex items-center gap-1 text-sm font-semibold text-teal-700"
                onClick={() => downloadReceipt(receipt)}
              >
                <Download className="h-4 w-4" /> Receipt PDF
              </button>
            </div>
          ))}
        </section>
      )}

      {isLoading && <p>Loading plans...</p>}

      <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
        {plans.map((plan) => {
          const priced = plan.quotes?.find((item) => Number(item.months) === termMonths);
          const active = selected?.key === plan.key;
          return (
            <button
              key={plan.key}
              type="button"
              onClick={() => choosePlan(plan.key)}
              className={`bg-white rounded-2xl border p-5 text-left ${
                active ? "border-teal-500 shadow-md" : "border-slate-200"
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  {plan.popular && (
                    <p className="text-xs font-semibold text-teal-700 mb-1">Most popular</p>
                  )}
                  <h2 className="text-xl font-semibold">{plan.name}</h2>
                </div>
                {priced?.percentOff > 0 && (
                  <span className="rounded-full bg-red-50 px-2 py-1 text-xs font-bold text-red-600">
                    {priced.percentOff}% off
                  </span>
                )}
              </div>
              {priced ? (
                <p className="my-3">
                  {priced.save > 0 && (
                    <span className="block text-sm text-slate-400 line-through">
                      {money(priced.listPerMonth)}/mo
                    </span>
                  )}
                  <span className="text-3xl font-bold">
                    {money(priced.perMonth)}
                    <span className="text-sm font-normal text-slate-500">/mo</span>
                  </span>
                </p>
              ) : (
                <p className="text-3xl font-bold my-3">
                  {money(plan.price)}
                  <span className="text-sm font-normal text-slate-500">/mo</span>
                </p>
              )}
              <p className="text-sm text-slate-500 mb-4">
                {priced
                  ? `${money(priced.amount)} for ${priced.label}. Cancel anytime.`
                  : plan.description}
              </p>
              <ul className="space-y-2">
                {plan.features.map((feature) => (
                  <li key={feature} className="flex items-start gap-2 text-sm">
                    <Check className="w-4 h-4 text-teal-600 mt-0.5 shrink-0" />
                    {feature}
                  </li>
                ))}
              </ul>
              {planActive && current.plan === plan.key && (
                <p className="mt-4 text-sm font-medium text-teal-700">Current plan</p>
              )}
            </button>
          );
        })}
      </div>

      {selected && quote && (
        <div ref={summaryRef} className="mt-6 grid gap-4 lg:grid-cols-2">
          <div className="bg-white rounded-2xl border border-slate-200 p-5">
            <h2 className="text-lg font-semibold">{selected.name}</h2>
            <p className="text-sm text-slate-500 mb-5">{selected.description}</p>
            <p className="text-sm font-medium mb-2">Period</p>
            <PeriodSelect
              terms={terms}
              months={termMonths}
              onChange={(next) => {
                setMonths(next);
                setApplied(null);
                if (coupon.trim()) applyCoupon.mutate(next);
              }}
            />
            <p className="mt-3 text-sm text-slate-500">
              for {quote.months} {quote.months === 1 ? "month" : "months"}. Cancel anytime.
            </p>
            <div className="mt-6 flex items-end justify-between gap-4">
              <div>
                {quote.listPrice > due && (
                  <p className="text-sm font-semibold text-red-600">Save {money(quote.listPrice - due)}</p>
                )}
              </div>
              <div className="text-right">
                <p className="text-3xl font-bold">
                  {money(Math.round(due / quote.months))}
                  <span className="text-base font-normal text-slate-500">/mo</span>
                </p>
                {quote.listPrice > due && (
                  <p className="text-sm text-slate-400 line-through">
                    {money(quote.listPerMonth)}/mo
                  </p>
                )}
              </div>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-5">
            <h2 className="text-lg font-semibold mb-4">Order summary</h2>
            <div className="flex items-start justify-between gap-4 text-sm">
              <div>
                <p className="font-medium">{selected.name}</p>
                <p className="text-slate-500">{periodLabel} period</p>
              </div>
              <div className="text-right">
                {quote.save > 0 && (
                  <p className="text-slate-400 line-through">{money(quote.listPrice)}</p>
                )}
                <p className="font-medium">{money(quote.amount)}</p>
              </div>
            </div>
            {couponQuote?.coupon && (
              <div className="mt-3 flex items-center justify-between text-sm">
                <p className="text-teal-700">Coupon {couponQuote.coupon}</p>
                <p className="text-teal-700">−{money(couponQuote.discount || 0)}</p>
              </div>
            )}
            <div className="mt-4 flex items-center justify-between border-t pt-4">
              <p className="font-semibold">Total</p>
              <div className="text-right">
                {quote.listPrice > due && (
                  <p className="text-sm text-slate-400 line-through">{money(quote.listPrice)}</p>
                )}
                <p className="text-xl font-bold">{money(due)}</p>
              </div>
            </div>

            {couponOpen ? (
              <div className="mt-4 flex gap-2">
                <input
                  type="text"
                  className="w-full border rounded-xl px-3 py-2 uppercase"
                  placeholder="Coupon code"
                  value={coupon}
                  onChange={(event) => {
                    setCoupon(event.target.value.toUpperCase());
                    setApplied(null);
                  }}
                  autoComplete="off"
                />
                <button
                  type="button"
                  onClick={() => applyCoupon.mutate(termMonths)}
                  disabled={!coupon.trim() || applyCoupon.isLoading}
                  className="rounded-xl border border-teal-600 px-4 text-sm font-semibold text-teal-700 disabled:opacity-50"
                >
                  {applyCoupon.isLoading ? "Checking..." : "Apply"}
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setCouponOpen(true)}
                className="mt-4 text-sm font-semibold text-teal-700"
              >
                Have a coupon code?
              </button>
            )}
            <p className="mt-2 text-xs text-slate-400">
              {couponNeedsApply
                ? "Apply the coupon or clear the code before continuing."
                : "A 100% coupon starts the plan with no payment."}
            </p>

            <button
              type="button"
              onClick={() => checkout.mutate(savedInvoice ? { invoiceId: savedInvoice.id } : order)}
              disabled={!canManage || busy || couponNeedsApply || invoiceQuery.isLoading || due == null}
              className="mt-5 w-full rounded-xl bg-teal-600 py-3 font-semibold text-white disabled:opacity-60"
            >
              {checkout.isLoading ? "Continuing..." : due === 0 ? "Activate plan" : "Pay now"}
            </button>
            {canManage && due > 0 && (
              <button
                type="button"
                disabled={busy || couponNeedsApply || invoiceQuery.isLoading}
                onClick={() => {
                  if (!savedInvoice) return createInvoice.mutate(order);
                  if (savedInvoice.id === focusedInvoice) {
                    invoiceRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
                  } else {
                    setFocusedInvoice(savedInvoice.id);
                  }
                }}
                className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-teal-600 py-3 font-semibold text-teal-700 hover:bg-teal-50 disabled:opacity-60"
              >
                <FileText className="h-4 w-4" />
                {createInvoice.isLoading ? "Saving..." : savedInvoice ? "View saved invoice" : "Create invoice & pay later"}
              </button>
            )}
            <p className="mt-3 text-xs text-slate-500">
              {!canManage ? "Ask your billing administrator to manage this plan."
                : due === 0 ? "No payment required."
                : "Saved invoices stay in Billing. Your plan starts or renews after payment."}
            </p>
          </div>
        </div>
      )}
    </div>
  );
};

export default BillingPage;
