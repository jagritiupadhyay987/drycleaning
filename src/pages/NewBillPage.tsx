import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Plus, Trash2, Check, UserCheck } from 'lucide-react';
import {
  createBill,
  editBill,
  fetchBillDetail,
  fetchNextBillNumber,
  fetchRates,
  lookupCustomerByMobile,
} from '../lib/store.ts';
import {
  addDaysIso,
  formatINR,
  formatPlainNumber,
  getPaymentStatusLabel,
  previewBillTotals,
} from '../lib/format.ts';
import type {
  AuthUser,
  BillDetail,
  Customer,
  DiscountType,
  GarmentRate,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  ServiceType,
} from '../types.ts';

interface NewBillPageProps {
  currentUser: AuthUser;
  billId?: string | null;
  onBillCreated: (bill: BillDetail) => void;
  onCancelEdit: () => void;
  onNotify: (message: string, type?: 'success' | 'error') => void;
}

interface DraftLine {
  localId: number;
  garmentName: string;
  serviceType: ServiceType;
  quantity: string;
  rate: string;
}

let lineSeq = 1;

function makeEmptyLine(defaultRate?: GarmentRate): DraftLine {
  lineSeq += 1;
  return {
    localId: lineSeq,
    garmentName: defaultRate?.name ?? 'Shirt',
    serviceType: 'dry_clean',
    quantity: '1',
    rate: defaultRate ? String(defaultRate.rateDryClean) : '70',
  };
}

function getRateForService(rateObj: GarmentRate, service: ServiceType): number {
  if (service === 'dry_clean') return rateObj.rateDryClean;
  if (service === 'wash') return rateObj.rateWash;
  return rateObj.ratePress;
}

interface GarmentNameInputProps {
  id: string;
  value: string;
  rates: GarmentRate[];
  placeholder: string;
  className: string;
  onChange: (value: string) => void;
  onSelect: (name: string) => void;
}

function GarmentNameInput({
  id,
  value,
  rates,
  placeholder,
  className,
  onChange,
  onSelect,
}: GarmentNameInputProps) {
  const firstOptionRef = useRef<HTMLButtonElement>(null);
  const [focused, setFocused] = useState(false);
  const query = value.trim().toLowerCase();
  const matches = focused && query
    ? rates
        .filter((rate) => rate.name.toLowerCase().startsWith(query))
        .slice(0, 8)
    : [];
  const listId = `garment-options-${id}`;

  return (
    <div
      className="relative"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false);
      }}
    >
      <input
        id={id}
        type="text"
        required
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={matches.length > 0}
        aria-controls={listId}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onFocus={() => setFocused(true)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' && matches.length > 0) {
            event.preventDefault();
            firstOptionRef.current?.focus();
          }
        }}
        placeholder={placeholder}
        className={className}
      />
      {matches.length > 0 ? (
        <div
          id={listId}
          role="listbox"
          className="absolute z-30 left-0 right-0 top-full mt-1 max-h-56 overflow-y-auto bg-white border border-[#D4D4D8] rounded-lg shadow-lg"
        >
          {matches.map((rate, index) => (
            <button
              key={rate.id}
              ref={index === 0 ? firstOptionRef : undefined}
              type="button"
              role="option"
              aria-selected="false"
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => {
                onSelect(rate.name);
                setFocused(false);
              }}
              className="w-full px-3 py-2.5 text-left text-sm text-[#18181B] hover:bg-[#F4F4F5] border-b last:border-b-0 border-[#F4F4F5]"
            >
              {rate.name}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function NewBillPage({
  currentUser,
  billId,
  onBillCreated,
  onCancelEdit,
  onNotify,
}: NewBillPageProps) {
  const isEditing = Boolean(billId);
  const [existingBill, setExistingBill] = useState<BillDetail | null>(null);
  const [loadingBill, setLoadingBill] = useState(Boolean(billId));
  const [nextBillNumber, setNextBillNumber] = useState<number>(10203);
  const [billNumberInput, setBillNumberInput] = useState('10203');
  const [billDate, setBillDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [deliveryDate, setDeliveryDate] = useState<string>(() =>
    addDaysIso(new Date().toISOString().slice(0, 10), 2)
  );

  const [customerMobile, setCustomerMobile] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerAddress, setCustomerAddress] = useState('');
  const [matchedCustomer, setMatchedCustomer] = useState<Customer | null>(null);
  const [mobileSuggestions, setMobileSuggestions] = useState<Customer[]>([]);

  const [rates, setRates] = useState<GarmentRate[]>([]);
  const [items, setItems] = useState<DraftLine[]>([makeEmptyLine()]);

  const [discountEnabled, setDiscountEnabled] = useState(false);
  const [discountAmountInput, setDiscountAmountInput] = useState('');
  const [discountType, setDiscountType] = useState<DiscountType>('amount');
  const [paymentMode, setPaymentMode] = useState<'unpaid' | 'partial' | 'paid'>('unpaid');
  const [amountPaidInput, setAmountPaidInput] = useState('0');
  const [fixedAmountPaid, setFixedAmountPaid] = useState(0);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [orderStatus, setOrderStatus] = useState<OrderStatus>('pending');
  const [notes, setNotes] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const lookupTimer = useRef<number | null>(null);

  useEffect(() => {
    async function bootstrap() {
      setLoadingBill(Boolean(billId));
      try {
        const [meta, rateList, bill] = await Promise.all([
          fetchNextBillNumber(),
          fetchRates(false),
          billId ? fetchBillDetail(billId) : Promise.resolve(null),
        ]);
        setNextBillNumber(meta.nextBillNumber);
        setRates(rateList);
        if (bill) {
          setExistingBill(bill);
          setBillNumberInput(String(bill.billNumber));
          setBillDate(bill.billDate);
          setDeliveryDate(bill.deliveryDate);
          setCustomerMobile(bill.customerMobile === '-' ? '' : bill.customerMobile);
          setCustomerName(bill.customerName === '-' ? '' : bill.customerName);
          setCustomerAddress(bill.customerAddress);
          setItems(
            bill.items.map((item) => ({
              localId: ++lineSeq,
              garmentName: item.garmentName,
              serviceType: item.serviceType,
              quantity: String(item.quantity),
              rate: String(item.rate),
            }))
          );
          setDiscountEnabled(bill.discountValue > 0);
          setDiscountAmountInput(String(bill.discountValue));
          setDiscountType(bill.discountType);
          setFixedAmountPaid(bill.amountPaid);
          setAmountPaidInput(String(bill.amountPaid));
          setPaymentMode(bill.paymentStatus);
          setOrderStatus(bill.orderStatus);
          setNotes(bill.notes);
        } else {
          setBillNumberInput(String(meta.nextBillNumber));
          setBillDate(meta.today);
          setDeliveryDate(addDaysIso(meta.today, 2));
        }
        if (!bill && rateList.length > 0) {
          const shirt = rateList.find((r) => r.name.toLowerCase() === 'shirt') ?? rateList[0];
          setItems([makeEmptyLine(shirt)]);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not load rate list.');
      } finally {
        setLoadingBill(false);
      }
    }
    void bootstrap();
  }, [billId]);

  function handleMobileChange(val: string) {
    const cleaned = val.replace(/[^\d+\s-]/g, '').slice(0, 15);
    setCustomerMobile(cleaned);
    setMatchedCustomer(null);

    if (lookupTimer.current) {
      window.clearTimeout(lookupTimer.current);
    }

    const digits = cleaned.replace(/\D/g, '');
    if (isEditing) return;
    if (digits.length < 4) {
      setMobileSuggestions([]);
      return;
    }

    lookupTimer.current = window.setTimeout(async () => {
      try {
        const res = await lookupCustomerByMobile(digits);
        if (res.customer) {
          setMatchedCustomer(res.customer);
          setCustomerName(res.customer.name);
          setCustomerAddress(res.customer.address);
          setMobileSuggestions([]);
        } else {
          setMobileSuggestions(res.matches);
        }
      } catch {
        // Ignore transient lookup failures while typing
      }
    }, 220);
  }

  function applySuggestedCustomer(c: Customer) {
    setCustomerMobile(c.mobile);
    setCustomerName(c.name);
    setCustomerAddress(c.address);
    setMatchedCustomer(c);
    setMobileSuggestions([]);
  }

  function updateItem(localId: number, patch: Partial<DraftLine>) {
    setItems((prev) =>
      prev.map((line) => {
        if (line.localId !== localId) return line;
        const next = { ...line, ...patch };
        if (patch.garmentName !== undefined || patch.serviceType !== undefined) {
          const found = rates.find(
            (r) => r.name.toLowerCase() === next.garmentName.trim().toLowerCase()
          );
          if (found) {
            const autoRate = getRateForService(found, next.serviceType);
            next.rate = String(autoRate);
          }
        }
        return next;
      })
    );
  }

  function addItemRow() {
    const fallback = rates[0];
    setItems((prev) => [...prev, makeEmptyLine(fallback)]);
  }

  function removeItemRow(localId: number) {
    setItems((prev) => (prev.length === 1 ? prev : prev.filter((l) => l.localId !== localId)));
  }

  const parsedItemsForPreview = items.map((l) => ({
    quantity: Number(l.quantity) || 0,
    rate: Number(l.rate) || 0,
  }));

  const discValNum = discountEnabled ? Number(discountAmountInput) || 0 : 0;
  const prelimTotals = previewBillTotals(parsedItemsForPreview, discountType, discValNum, 0);

  const effectivePaidInput =
    isEditing
      ? fixedAmountPaid
      : paymentMode === 'paid'
      ? prelimTotals.totalAmount
      : paymentMode === 'unpaid'
        ? 0
        : Number(amountPaidInput) || 0;

  const calculatedTotals = previewBillTotals(
    parsedItemsForPreview,
    discountType,
    discValNum,
    effectivePaidInput
  );
  const totals = isEditing
    ? {
        ...calculatedTotals,
        amountPaid: fixedAmountPaid,
        balanceDue: Math.max(0, calculatedTotals.totalAmount - fixedAmountPaid),
        paymentStatus:
          calculatedTotals.totalAmount <= fixedAmountPaid
            ? 'paid'
            : fixedAmountPaid > 0
              ? 'partial'
              : 'unpaid' as PaymentStatus,
      }
    : calculatedTotals;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const billInput = {
        customerName: customerName.trim(),
        customerMobile: customerMobile.trim(),
        customerAddress: customerAddress.trim(),
        billDate,
        deliveryDate,
        discountType,
        discountValue: discValNum,
        orderStatus,
        notes: notes.trim(),
        items: items.map((l) => ({
          garmentName: l.garmentName.trim(),
          serviceType: l.serviceType,
          quantity: Number(l.quantity),
          rate: Number(l.rate),
        })),
      };
      const savedBill = billId
        ? await editBill(billId, billInput, currentUser)
        : await createBill(
            {
              ...billInput,
              billNumber: Number(billNumberInput),
              amountPaid: effectivePaidInput,
              paymentMethod,
            },
            currentUser
          );

      onNotify(
        billId
          ? `Bill #${savedBill.billNumber} updated successfully.`
          : `Bill #${savedBill.billNumber} saved successfully.`,
        'success'
      );
      onBillCreated(savedBill);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save bill.';
      setError(msg);
      onNotify(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#18181B]">
            {isEditing ? `Edit Bill #${existingBill?.billNumber ?? billNumberInput}` : 'New Bill'}
          </h1>
          {isEditing ? (
            <p className="text-sm text-[#52525B] mt-0.5">
              Update bill details. Payment records and the amount already paid stay unchanged.
            </p>
          ) : (
            <p className="text-sm text-[#52525B] mt-0.5 tabular-nums">
              Automatic suggestion: <span className="font-mono font-semibold text-[#B91C1C]">#{nextBillNumber}</span>
            </p>
          )}
        </div>
        <div className="flex items-end gap-3">
          {isEditing ? (
            <button
              type="button"
              onClick={onCancelEdit}
              className="h-11 px-4 text-sm font-semibold text-[#3F3F46] border border-[#D4D4D8] hover:bg-[#F4F4F5] rounded-lg"
            >
              Cancel
            </button>
          ) : null}
          <div>
            <label htmlFor="bill-number" className="block text-xs font-semibold text-[#3F3F46] mb-1">
              Bill Number
            </label>
            <input
              id="bill-number"
              type="number"
              required
              min={10203}
              max={99999999}
              step={1}
              readOnly={isEditing}
              value={billNumberInput}
              onChange={(e) => setBillNumberInput(e.target.value)}
              className="h-11 w-36 px-3 text-sm font-mono bg-white border border-[#D4D4D8] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#B91C1C]/20 focus:border-[#B91C1C] tabular-nums read-only:bg-[#F4F4F5]"
            />
          </div>
          <button
            type="submit"
            disabled={
              submitting ||
              loadingBill ||
              (isEditing && (!existingBill || totals.totalAmount < fixedAmountPaid))
            }
            className="h-11 px-5 flex items-center gap-2 text-sm font-semibold text-white bg-[#B91C1C] hover:bg-[#991B1B] disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
          >
            <Check className="w-4 h-4" />
            <span>
              {loadingBill
                ? 'Loading Bill…'
                : submitting
                  ? isEditing
                    ? 'Updating Bill…'
                    : 'Saving Bill…'
                  : isEditing
                    ? 'Update Bill'
                    : 'Save Bill'}
            </span>
          </button>
        </div>
      </div>

      {error ? (
        <div
          role="alert"
          className="px-4 py-3 text-sm text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-lg break-words"
        >
          {error}
        </div>
      ) : null}
      {isEditing && totals.totalAmount < fixedAmountPaid ? (
        <div
          role="alert"
          className="px-4 py-3 text-sm text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-lg"
        >
          The updated total cannot be less than the amount already paid ({formatINR(fixedAmountPaid)}).
        </div>
      ) : null}

      {/* Section 1: Dates & Customer */}
      <section className="bg-white border border-[#E4E4E7] rounded-xl p-5 space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="bill-date" className="block text-xs font-semibold text-[#3F3F46] mb-1.5">
              Bill Date
            </label>
            <input
              id="bill-date"
              type="date"
              required
              value={billDate}
              onChange={(e) => setBillDate(e.target.value)}
              className="w-full h-11 px-3 text-sm bg-white border border-[#D4D4D8] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#B91C1C]/20 focus:border-[#B91C1C] tabular-nums"
            />
          </div>
          <div>
            <label
              htmlFor="delivery-date"
              className="block text-xs font-semibold text-[#3F3F46] mb-1.5"
            >
              Delivery Date
            </label>
            <input
              id="delivery-date"
              type="date"
              required
              min={billDate}
              value={deliveryDate}
              onChange={(e) => setDeliveryDate(e.target.value)}
              className="w-full h-11 px-3 text-sm bg-white border border-[#D4D4D8] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#B91C1C]/20 focus:border-[#B91C1C] tabular-nums"
            />
          </div>
        </div>

        <div className="border-t border-[#F4F4F5] pt-5 grid grid-cols-1 sm:grid-cols-12 gap-4">
          <div className="sm:col-span-4 relative">
            <label
              htmlFor="cust-mobile"
              className="block text-xs font-semibold text-[#3F3F46] mb-1.5"
            >
              Customer Mobile (Optional)
            </label>
            <input
              id="cust-mobile"
              type="tel"
              value={customerMobile}
              onChange={(e) => handleMobileChange(e.target.value)}
              placeholder="10-digit mobile number or -"
              autoComplete="tel"
              readOnly={isEditing}
              className="w-full h-11 px-3 text-sm font-mono bg-white border border-[#D4D4D8] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#B91C1C]/20 focus:border-[#B91C1C] tabular-nums read-only:bg-[#F4F4F5]"
            />
            {matchedCustomer ? (
              <div className="mt-1.5 flex items-center gap-1.5 text-xs text-[#15803D] font-medium">
                <UserCheck className="w-3.5 h-3.5 shrink-0" />
                <span>Saved customer details filled automatically</span>
              </div>
            ) : null}

            {mobileSuggestions.length > 0 ? (
              <div className="absolute z-20 left-0 right-0 mt-1 bg-white border border-[#D4D4D8] rounded-lg shadow-lg overflow-hidden">
                {mobileSuggestions.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => applySuggestedCustomer(c)}
                    className="w-full px-3 py-2.5 text-left hover:bg-[#F4F4F5] border-b last:border-b-0 border-[#F4F4F5]"
                  >
                    <div className="text-sm font-medium text-[#18181B]">{c.name}</div>
                    <div className="text-xs font-mono text-[#71717A] tabular-nums">{c.mobile}</div>
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <div className="sm:col-span-4">
            <label
              htmlFor="cust-name"
              className="block text-xs font-semibold text-[#3F3F46] mb-1.5"
            >
              Customer Name (Optional)
            </label>
            <input
              id="cust-name"
              type="text"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="Full name or -"
              className="w-full h-11 px-3 text-sm bg-white border border-[#D4D4D8] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#B91C1C]/20 focus:border-[#B91C1C]"
            />
          </div>

          <div className="sm:col-span-4">
            <label
              htmlFor="cust-address"
              className="block text-xs font-semibold text-[#3F3F46] mb-1.5"
            >
              Address (Optional)
            </label>
            <input
              id="cust-address"
              type="text"
              value={customerAddress}
              onChange={(e) => setCustomerAddress(e.target.value)}
              placeholder="House / Block, South City-I"
              className="w-full h-11 px-3 text-sm bg-white border border-[#D4D4D8] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#B91C1C]/20 focus:border-[#B91C1C]"
            />
          </div>
        </div>
      </section>

      {/* Section 2: Bill Items Table */}
      <section className="bg-white border border-[#E4E4E7] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E4E4E7] flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[#18181B]">Garments</h2>
            <p className="text-xs text-[#71717A] mt-0.5">
              Select a garment and type to fill the saved rate automatically.
            </p>
          </div>
          <button
            type="button"
            onClick={addItemRow}
            className="h-9 px-3 flex items-center gap-1.5 text-xs font-semibold text-[#B91C1C] bg-[#FEF2F2] hover:bg-[#FEE2E2] rounded-lg transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Add Item</span>
          </button>
        </div>

        {/* Desktop Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-[#E4E4E7] bg-[#FAFAFA] text-xs text-[#52525B]">
                <th className="py-2.5 px-3 text-center font-semibold w-14">S.No.</th>
                <th className="py-2.5 px-3 text-left font-semibold">Garment</th>
                <th className="py-2.5 px-3 text-left font-semibold w-36">Type</th>
                <th className="py-2.5 px-3 text-right font-semibold w-24">Qty</th>
                <th className="py-2.5 px-3 text-right font-semibold w-28">Rate (₹)</th>
                <th className="py-2.5 px-3 text-right font-semibold w-28">Amount (₹)</th>
                <th className="py-2.5 px-3 w-12" />
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F4F4F5]">
              {items.map((line, index) => {
                const qty = Number(line.quantity) || 0;
                const rate = Number(line.rate) || 0;
                const amount = qty * rate;
                return (
                  <tr key={line.localId}>
                    <td className="py-2.5 px-3 text-center font-mono text-xs text-[#71717A] tabular-nums">
                      {index + 1}
                    </td>
                    <td className="py-2.5 px-3">
                      <GarmentNameInput
                        id={`garment-name-desktop-${line.localId}`}
                        value={line.garmentName}
                        rates={rates}
                        onChange={(garmentName) => updateItem(line.localId, { garmentName })}
                        onSelect={(garmentName) => updateItem(line.localId, { garmentName })}
                        placeholder="Select or type garment"
                        className="w-full h-10 px-3 text-sm bg-white border border-[#D4D4D8] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#B91C1C]/20 focus:border-[#B91C1C]"
                      />
                    </td>
                    <td className="py-2.5 px-3">
                      <select
                        value={line.serviceType}
                        onChange={(e) =>
                          updateItem(line.localId, {
                            serviceType: e.target.value as ServiceType,
                          })
                        }
                        className="w-full h-10 px-2.5 text-sm bg-white border border-[#D4D4D8] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#B91C1C]/20 focus:border-[#B91C1C]"
                      >
                        <option value="dry_clean">Dry Clean</option>
                        <option value="wash">Wash</option>
                        <option value="press">Press</option>
                      </select>
                    </td>
                    <td className="py-2.5 px-3">
                      <input
                        type="number"
                        required
                        min="0.5"
                        step="any"
                        value={line.quantity}
                        onChange={(e) => updateItem(line.localId, { quantity: e.target.value })}
                        className="w-full h-10 px-2.5 text-sm text-right font-mono tabular-nums bg-white border border-[#D4D4D8] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#B91C1C]/20 focus:border-[#B91C1C]"
                      />
                    </td>
                    <td className="py-2.5 px-3">
                      <input
                        type="number"
                        required
                        min="0"
                        step="any"
                        value={line.rate}
                        onChange={(e) => updateItem(line.localId, { rate: e.target.value })}
                        className="w-full h-10 px-2.5 text-sm text-right font-mono tabular-nums bg-white border border-[#D4D4D8] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#B91C1C]/20 focus:border-[#B91C1C]"
                      />
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-[#18181B]">
                      {formatPlainNumber(amount)}
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      <button
                        type="button"
                        onClick={() => removeItemRow(line.localId)}
                        disabled={items.length === 1}
                        aria-label={`Remove item ${index + 1}`}
                        className="h-9 w-9 inline-flex items-center justify-center text-[#71717A] hover:text-[#B91C1C] disabled:opacity-30 rounded-lg hover:bg-[#FEF2F2]"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Mobile Stacked Item Editor */}
        <div className="md:hidden divide-y divide-[#E4E4E7]">
          {items.map((line, index) => {
            const qty = Number(line.quantity) || 0;
            const rate = Number(line.rate) || 0;
            const amount = qty * rate;
            return (
              <div key={line.localId} className="p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#52525B] tabular-nums">
                    Item #{index + 1}
                  </span>
                  <div className="flex items-center gap-3">
                    <span className="text-sm font-mono font-semibold text-[#18181B] tabular-nums">
                      ₹{formatPlainNumber(amount)}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeItemRow(line.localId)}
                      disabled={items.length === 1}
                      aria-label={`Remove item ${index + 1}`}
                      className="h-8 w-8 flex items-center justify-center text-[#71717A] hover:text-[#B91C1C] disabled:opacity-30"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <GarmentNameInput
                  id={`garment-name-mobile-${line.localId}`}
                  value={line.garmentName}
                  rates={rates}
                  onChange={(garmentName) => updateItem(line.localId, { garmentName })}
                  onSelect={(garmentName) => updateItem(line.localId, { garmentName })}
                  placeholder="Garment (e.g. Shirt, Suit)"
                  className="w-full h-11 px-3 text-sm bg-white border border-[#D4D4D8] rounded-lg"
                />
                <div className="grid grid-cols-3 gap-2">
                  <select
                    value={line.serviceType}
                    onChange={(e) =>
                      updateItem(line.localId, { serviceType: e.target.value as ServiceType })
                    }
                    className="h-11 px-2 text-xs bg-white border border-[#D4D4D8] rounded-lg"
                  >
                    <option value="dry_clean">Dry Clean</option>
                    <option value="wash">Wash</option>
                    <option value="press">Press</option>
                  </select>
                  <input
                    type="number"
                    required
                    min="0.5"
                    step="any"
                    value={line.quantity}
                    onChange={(e) => updateItem(line.localId, { quantity: e.target.value })}
                    placeholder="Qty"
                    className="h-11 px-2.5 text-sm font-mono tabular-nums text-right bg-white border border-[#D4D4D8] rounded-lg"
                  />
                  <input
                    type="number"
                    required
                    min="0"
                    step="any"
                    value={line.rate}
                    onChange={(e) => updateItem(line.localId, { rate: e.target.value })}
                    placeholder="Rate"
                    className="h-11 px-2.5 text-sm font-mono tabular-nums text-right bg-white border border-[#D4D4D8] rounded-lg"
                  />
                </div>
              </div>
            );
          })}
        </div>

        <div className="px-5 py-3 bg-[#FAFAFA] border-t border-[#E4E4E7]">
          <button
            type="button"
            onClick={addItemRow}
            className="text-xs font-semibold text-[#B91C1C] hover:underline flex items-center gap-1"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add another garment row</span>
          </button>
        </div>
      </section>

      {/* Section 3: Discount, Payment & Live Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-7 bg-white border border-[#E4E4E7] rounded-xl p-5 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3 h-11 px-3 bg-[#FAFAFA] border border-[#E4E4E7] rounded-lg">
                <label
                  htmlFor="discount-toggle"
                  className="text-xs font-semibold text-[#3F3F46] cursor-pointer select-none"
                >
                  Give Discount
                </label>
                <button
                  id="discount-toggle"
                  type="button"
                  role="switch"
                  aria-checked={discountEnabled}
                  onClick={() => {
                    setDiscountEnabled((prev) => {
                      const next = !prev;
                      if (!next) setDiscountAmountInput('');
                      return next;
                    });
                  }}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors ${
                    discountEnabled ? 'bg-[#B91C1C]' : 'bg-[#D4D4D8]'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform mt-0.5 ${
                      discountEnabled ? 'translate-x-5.5' : 'translate-x-0.5'
                    }`}
                  />
                </button>
              </div>
              {discountEnabled ? (
                <div>
                  {isEditing ? (
                    <div className="mb-2">
                      <label
                        htmlFor="discount-type"
                        className="block text-xs font-medium text-[#52525B] mb-1"
                      >
                        Discount Type
                      </label>
                      <select
                        id="discount-type"
                        value={discountType}
                        onChange={(e) => setDiscountType(e.target.value as DiscountType)}
                        className="w-full h-10 px-3 text-sm bg-white border border-[#D4D4D8] rounded-lg"
                      >
                        <option value="amount">Fixed amount</option>
                        <option value="percent">Percentage</option>
                      </select>
                    </div>
                  ) : null}
                  <label
                    htmlFor="discount-amount"
                    className="block text-xs font-medium text-[#52525B] mb-1"
                  >
                    {discountType === 'percent' ? 'Discount (%)' : 'Discount Amount (₹)'}
                  </label>
                  <input
                    id="discount-amount"
                    type="number"
                    min="0"
                    max={discountType === 'percent' ? 100 : prelimTotals.subtotal}
                    step="any"
                    value={discountAmountInput}
                    onChange={(e) => setDiscountAmountInput(e.target.value)}
                    placeholder="Enter discount amount"
                    className="w-full h-11 px-3 text-sm font-mono tabular-nums bg-white border border-[#D4D4D8] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#B91C1C]/20 focus:border-[#B91C1C]"
                  />
                </div>
              ) : null}
            </div>

            <div>
              <label
                htmlFor="order-status"
                className="block text-xs font-semibold text-[#3F3F46] mb-1.5"
              >
                Order Status
              </label>
              <select
                id="order-status"
                value={orderStatus}
                onChange={(e) => setOrderStatus(e.target.value as OrderStatus)}
                className="w-full h-11 px-3 text-sm bg-white border border-[#D4D4D8] rounded-lg"
              >
                <option value="pending">Pending</option>
                <option value="processing">Processing</option>
                <option value="ready">Ready</option>
                <option value="delivered">Delivered</option>
                {isEditing ? <option value="cancelled">Cancelled</option> : null}
              </select>
            </div>
          </div>

          {isEditing ? (
            <div className="rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] p-3 text-sm">
              <div className="font-semibold text-[#3F3F46]">Recorded payments are unchanged</div>
              <div className="mt-1 text-xs text-[#71717A]">
                Paid so far: {formatINR(fixedAmountPaid)}. Adjust the bill total above; it cannot be lower than this amount.
              </div>
            </div>
          ) : (
            <>
              <div>
                <label className="block text-xs font-semibold text-[#3F3F46] mb-1.5">
                  Payment Status
                </label>
                <div className="grid grid-cols-3 gap-1 p-1 bg-[#F4F4F5] rounded-lg">
                  {(['unpaid', 'partial', 'paid'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => {
                        setPaymentMode(mode);
                        if (mode === 'partial' && Number(amountPaidInput) <= 0) {
                          setAmountPaidInput(String(Math.round(prelimTotals.totalAmount / 2)));
                        }
                      }}
                      className={`h-9 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                        paymentMode === mode
                          ? 'bg-white text-[#18181B] shadow-sm'
                          : 'text-[#52525B] hover:text-[#18181B]'
                      }`}
                    >
                      {mode === 'paid' ? 'Paid' : mode === 'partial' ? 'Partial' : 'Unpaid'}
                    </button>
                  ))}
                </div>
              </div>

              {paymentMode !== 'unpaid' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {paymentMode === 'partial' ? (
                    <div>
                      <label
                        htmlFor="amount-paid"
                        className="block text-xs font-semibold text-[#3F3F46] mb-1.5"
                      >
                        Amount Paid (₹)
                      </label>
                      <input
                        id="amount-paid"
                        type="number"
                        min="0"
                        max={prelimTotals.totalAmount}
                        step="any"
                        value={amountPaidInput}
                        onChange={(e) => setAmountPaidInput(e.target.value)}
                        className="w-full h-11 px-3 text-sm font-mono tabular-nums bg-white border border-[#D4D4D8] rounded-lg"
                      />
                    </div>
                  ) : null}

                  <div>
                    <label
                      htmlFor="payment-method"
                      className="block text-xs font-semibold text-[#3F3F46] mb-1.5"
                    >
                      Payment Method
                    </label>
                    <select
                      id="payment-method"
                      value={paymentMethod}
                      onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                      className="w-full h-11 px-3 text-sm bg-white border border-[#D4D4D8] rounded-lg"
                    >
                      <option value="cash">Cash</option>
                      <option value="upi">UPI</option>
                      <option value="card">Card</option>
                      <option value="bank">Bank Transfer</option>
                    </select>
                  </div>
                </div>
              ) : null}
            </>
          )}

          <div>
            <label htmlFor="bill-notes" className="block text-xs font-semibold text-[#3F3F46] mb-1.5">
              Special Instructions / Notes (Optional)
            </label>
            <textarea
              id="bill-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Starch lightly, delicate silk embroidery, ring bell at gate"
              className="w-full px-3 py-2 text-sm bg-white border border-[#D4D4D8] rounded-lg focus:outline-none focus:ring-2 focus:ring-[#B91C1C]/20 focus:border-[#B91C1C]"
            />
          </div>
        </section>

        <section className="lg:col-span-5 bg-white border border-[#E4E4E7] rounded-xl p-5 flex flex-col justify-between">
          <div>
            <h2 className="text-base font-semibold text-[#18181B] mb-4">Bill Summary</h2>
            <div className="space-y-2.5 text-sm tabular-nums">
              <div className="flex justify-between">
                <span className="text-[#52525B]">Subtotal</span>
                <span className="font-mono">{formatINR(totals.subtotal)}</span>
              </div>
              {totals.discountAmount > 0 ? (
                <div className="flex justify-between">
                  <span className="text-[#52525B]">Discount</span>
                  <span className="font-mono">-{formatINR(totals.discountAmount)}</span>
                </div>
              ) : null}
              <div className="flex justify-between pt-3 mt-2 border-t border-[#E4E4E7] text-base font-bold text-[#B91C1C]">
                <span>Grand Total</span>
                <span className="font-mono">{formatINR(totals.totalAmount)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#52525B]">
                  Paid ({getPaymentStatusLabel(totals.paymentStatus)})
                </span>
                <span className="font-mono">{formatINR(totals.amountPaid)}</span>
              </div>
              <div className="flex justify-between font-semibold">
                <span className="text-[#18181B]">Balance Due</span>
                <span
                  className={`font-mono ${
                    totals.balanceDue > 0 ? 'text-[#B91C1C]' : 'text-[#15803D]'
                  }`}
                >
                  {formatINR(totals.balanceDue)}
                </span>
              </div>
            </div>
          </div>

          <div className="mt-6 space-y-2">
            <button
              type="submit"
              disabled={
                submitting ||
                loadingBill ||
                (isEditing && (!existingBill || totals.totalAmount < fixedAmountPaid))
              }
              className="w-full h-12 flex items-center justify-center gap-2 text-sm font-semibold text-white bg-[#B91C1C] hover:bg-[#991B1B] disabled:opacity-60 rounded-lg transition-colors"
            >
              <Check className="w-4 h-4" />
              <span>
                {submitting
                  ? isEditing
                    ? 'Updating Bill…'
                    : 'Saving & Verifying…'
                  : isEditing
                    ? `Update Bill #${billNumberInput}`
                    : `Save Bill #${nextBillNumber}`}
              </span>
            </button>
            <p className="text-[11px] text-[#71717A] text-center">
              Totals and bill numbering are verified atomically before saving to the cloud.
            </p>
          </div>
        </section>
      </div>
    </form>
  );
}
