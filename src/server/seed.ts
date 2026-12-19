import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  groceryOrders,
  householdSettings,
  inventoryItems,
  itemEvents,
  paymentHistory,
  payments,
  priceHistory,
} from '../db/schema.ts';
import { addDaysISO, getTodayIST, normalizeItemName } from '../shared/types.ts';

export const DEFAULT_STAPLES = [
  { name: 'Milk', minQty: 2, unit: 'L', category: 'Dairy' },
  { name: 'Eggs', minQty: 6, unit: 'pcs', category: 'Dairy' },
  { name: 'Atta', minQty: 5, unit: 'kg', category: 'Grains & Pulses' },
  { name: 'Rice', minQty: 2, unit: 'kg', category: 'Grains & Pulses' },
  { name: 'Toor Dal', minQty: 1, unit: 'kg', category: 'Grains & Pulses' },
  { name: 'Cooking Oil', minQty: 1, unit: 'L', category: 'Spices' },
  { name: 'Curd', minQty: 400, unit: 'g', category: 'Dairy' },
];

export async function ensureUserSettingsAndSeed(userId: number, email: string): Promise<boolean> {
  const existingSettings = await db
    .select()
    .from(householdSettings)
    .where(eq(householdSettings.userId, userId))
    .limit(1);

  if (existingSettings.length > 0) {
    return false;
  }

  await db
    .insert(householdSettings)
    .values({
      userId,
      diet: 'veg',
      allergies: ['Peanuts'],
      staples: DEFAULT_STAPLES,
      reminderEmailEnabled: true,
      reminderEmail: email,
      reminderTimeIst: '09:00',
      monthlyReportEnabled: true,
    })
    .onConflictDoNothing();

  const existingPayments = await db
    .select({ id: payments.id })
    .from(payments)
    .where(eq(payments.userId, userId))
    .limit(1);

  if (existingPayments.length > 0) {
    return false;
  }

  const today = getTodayIST();
  const monthStart = `${today.slice(0, 7)}-01`;

  // 12 realistic Indian household payments
  const seededPayments = await db
    .insert(payments)
    .values([
      {
        userId,
        name: 'HDFC Regalia Credit Card',
        category: 'Credit card',
        amount: 12450,
        cycle: 'monthly',
        nextDueDate: addDaysISO(today, -2), // Overdue
        method: 'net banking',
        autoDebit: false,
        lastUsedStatus: 'used_this_week',
        lastUsedDate: today,
        notes: 'Check statement before paying',
      },
      {
        userId,
        name: 'BESCOM Electricity Bill',
        category: 'Electricity',
        amount: 2840,
        cycle: 'monthly',
        nextDueDate: addDaysISO(today, 3), // Due in 7 days
        method: 'UPI autopay',
        autoDebit: false,
        lastUsedStatus: 'used_this_week',
        lastUsedDate: today,
        notes: 'Monthly home power bill',
      },
      {
        userId,
        name: 'Airtel Xstream Fiber',
        category: 'Broadband',
        amount: 1179,
        cycle: 'monthly',
        nextDueDate: addDaysISO(today, 5), // Due in 7 days
        method: 'UPI autopay',
        autoDebit: true,
        lastUsedStatus: 'used_this_week',
        lastUsedDate: today,
        notes: '100 Mbps home broadband',
      },
      {
        userId,
        name: 'Jio Postpaid Family',
        category: 'Mobile',
        amount: 707,
        cycle: 'monthly',
        nextDueDate: addDaysISO(today, 11),
        method: 'UPI autopay',
        autoDebit: true,
        lastUsedStatus: 'used_this_week',
        lastUsedDate: today,
        notes: '2 SIMs included',
      },
      {
        userId,
        name: 'Washing Machine EMI',
        category: 'EMI',
        amount: 4200,
        cycle: 'monthly',
        nextDueDate: addDaysISO(today, 18),
        method: 'card',
        autoDebit: true,
        lastUsedStatus: 'used_this_week',
        lastUsedDate: today,
        notes: '4 months remaining',
      },
      {
        userId,
        name: 'Cult.fit Gym Membership',
        category: 'Gym',
        amount: 1499,
        cycle: 'monthly',
        nextDueDate: addDaysISO(today, 9),
        method: 'card',
        autoDebit: true,
        lastUsedStatus: 'not_used_30_plus',
        lastUsedDate: addDaysISO(today, -45),
        notes: 'Unused since last month',
      },
      {
        userId,
        name: 'Netflix Standard',
        category: 'OTT',
        amount: 649,
        cycle: 'monthly',
        nextDueDate: addDaysISO(today, 6), // Due in 7 days
        method: 'UPI autopay',
        autoDebit: true,
        lastUsedStatus: 'used_this_week',
        lastUsedDate: today,
        notes: 'Family living room TV',
      },
      {
        userId,
        name: 'Spotify Premium',
        category: 'OTT',
        amount: 119,
        cycle: 'monthly',
        nextDueDate: addDaysISO(today, 14),
        method: 'UPI autopay',
        autoDebit: true,
        lastUsedStatus: 'used_this_week',
        lastUsedDate: today,
        notes: 'Music app used daily',
      },
      {
        userId,
        name: 'Apple Music',
        category: 'OTT',
        amount: 99,
        cycle: 'monthly',
        nextDueDate: addDaysISO(today, 21),
        method: 'card',
        autoDebit: true,
        lastUsedStatus: 'not_used_30_plus',
        lastUsedDate: addDaysISO(today, -62),
        notes: 'Duplicate music subscription',
      },
      {
        userId,
        name: 'Google One 200 GB',
        category: 'Cloud storage',
        amount: 130,
        cycle: 'monthly',
        nextDueDate: addDaysISO(today, 16),
        method: 'UPI autopay',
        autoDebit: true,
        lastUsedStatus: 'used_this_month',
        lastUsedDate: addDaysISO(today, -8),
        notes: 'Phone photo backup',
      },
      {
        userId,
        name: 'iCloud+ 50 GB',
        category: 'Cloud storage',
        amount: 75,
        cycle: 'monthly',
        nextDueDate: addDaysISO(today, 23),
        method: 'card',
        autoDebit: true,
        lastUsedStatus: 'not_used_30_plus',
        lastUsedDate: addDaysISO(today, -40),
        notes: 'Duplicate cloud backup',
      },
      {
        userId,
        name: 'Zepto Pass',
        category: 'Delivery membership',
        amount: 99,
        cycle: 'monthly',
        nextDueDate: addDaysISO(today, 25),
        method: 'UPI autopay',
        autoDebit: true,
        lastUsedStatus: 'used_this_week',
        lastUsedDate: today,
        notes: 'Free delivery on orders above ₹99',
      },
    ])
    .returning();

  // Payment history for this month so spend summary reflects real bills paid
  await db.insert(paymentHistory).values([
    {
      userId,
      paymentId: seededPayments[1].id,
      paidDate: monthStart,
      amount: 2610,
      wasLate: false,
      lateFee: 0,
    },
    {
      userId,
      paymentId: seededPayments[2].id,
      paidDate: addDaysISO(monthStart, 1),
      amount: 1179,
      wasLate: false,
      lateFee: 0,
    },
    {
      userId,
      paymentId: seededPayments[6].id,
      paidDate: addDaysISO(monthStart, 2),
      amount: 649,
      wasLate: false,
      lateFee: 0,
    },
    {
      userId,
      paymentId: seededPayments[11].id,
      paidDate: addDaysISO(monthStart, 2),
      amount: 99,
      wasLate: false,
      lateFee: 0,
    },
  ]);

  // 20 realistic Indian kitchen items
  const kitchenData = [
    { name: 'Amul Taaza Milk', category: 'Dairy', qty: 1, unit: 'L', storage: 'Fridge', purchaseOffset: -3, expiryOffset: 1, est: false, price: 68, platform: 'Zepto' },
    { name: 'Malai Paneer', category: 'Dairy', qty: 200, unit: 'g', storage: 'Fridge', purchaseOffset: -4, expiryOffset: 2, est: false, price: 92, platform: 'Blinkit' },
    { name: 'Fresh Coriander', category: 'Vegetables', qty: 1, unit: 'packet', storage: 'Fridge', purchaseOffset: -3, expiryOffset: 0, est: true, price: 18, platform: 'Zepto' },
    { name: 'Tomatoes', category: 'Vegetables', qty: 500, unit: 'g', storage: 'Fridge', purchaseOffset: -4, expiryOffset: 2, est: true, price: 32, platform: 'BigBasket' },
    { name: 'Nestle Curd', category: 'Dairy', qty: 400, unit: 'g', storage: 'Fridge', purchaseOffset: -3, expiryOffset: 3, est: false, price: 42, platform: 'Instamart' },
    { name: 'Whole Wheat Bread', category: 'Snacks', qty: 1, unit: 'packet', storage: 'Pantry', purchaseOffset: -4, expiryOffset: 1, est: false, price: 48, platform: 'Blinkit' },
    { name: 'Spinach (Palak)', category: 'Vegetables', qty: 250, unit: 'g', storage: 'Fridge', purchaseOffset: -3, expiryOffset: 2, est: true, price: 28, platform: 'Zepto' },
    { name: 'Onions', category: 'Vegetables', qty: 1, unit: 'kg', storage: 'Pantry', purchaseOffset: -5, expiryOffset: 16, est: true, price: 44, platform: 'BigBasket' },
    { name: 'Potatoes', category: 'Vegetables', qty: 1.5, unit: 'kg', storage: 'Pantry', purchaseOffset: -5, expiryOffset: 18, est: true, price: 54, platform: 'BigBasket' },
    { name: 'Green Chillies', category: 'Vegetables', qty: 100, unit: 'g', storage: 'Fridge', purchaseOffset: -4, expiryOffset: 6, est: true, price: 16, platform: 'Zepto' },
    { name: 'Ginger', category: 'Vegetables', qty: 150, unit: 'g', storage: 'Fridge', purchaseOffset: -6, expiryOffset: 10, est: true, price: 25, platform: 'Blinkit' },
    { name: 'Robusta Bananas', category: 'Fruits', qty: 6, unit: 'pcs', storage: 'Pantry', purchaseOffset: -3, expiryOffset: 2, est: true, price: 38, platform: 'Zepto' },
    { name: 'Shimla Apples', category: 'Fruits', qty: 4, unit: 'pcs', storage: 'Fridge', purchaseOffset: -4, expiryOffset: 11, est: true, price: 136, platform: 'BigBasket' },
    { name: 'Aashirvaad Atta', category: 'Grains & Pulses', qty: 2, unit: 'kg', storage: 'Pantry', purchaseOffset: -12, expiryOffset: 75, est: false, price: 115, platform: 'BigBasket' },
    { name: 'India Gate Basmati Rice', category: 'Grains & Pulses', qty: 3, unit: 'kg', storage: 'Pantry', purchaseOffset: -15, expiryOffset: 180, est: false, price: 310, platform: 'BigBasket' },
    { name: 'Toor Dal', category: 'Grains & Pulses', qty: 0.5, unit: 'kg', storage: 'Pantry', purchaseOffset: -10, expiryOffset: 120, est: false, price: 96, platform: 'Blinkit' },
    { name: 'Fortune Sunflower Oil', category: 'Spices', qty: 1, unit: 'L', storage: 'Pantry', purchaseOffset: -8, expiryOffset: 210, est: false, price: 152, platform: 'Zepto' },
    { name: 'Frozen Green Peas', category: 'Frozen', qty: 500, unit: 'g', storage: 'Freezer', purchaseOffset: -9, expiryOffset: 140, est: false, price: 78, platform: 'Instamart' },
    { name: 'Amul Butter', category: 'Dairy', qty: 100, unit: 'g', storage: 'Fridge', purchaseOffset: -6, expiryOffset: 45, est: false, price: 58, platform: 'Zepto' },
    { name: 'Roasted Makhana', category: 'Snacks', qty: 100, unit: 'g', storage: 'Pantry', purchaseOffset: -5, expiryOffset: 60, est: false, price: 110, platform: 'Blinkit' },
  ];

  const insertedItems = await db
    .insert(inventoryItems)
    .values(
      kitchenData.map((item) => ({
        userId,
        name: item.name,
        normalizedName: normalizeItemName(item.name),
        category: item.category,
        qty: item.qty,
        unit: item.unit,
        storage: item.storage,
        purchaseDate: addDaysISO(today, item.purchaseOffset),
        expiryDate: addDaysISO(today, item.expiryOffset),
        expiryIsEstimated: item.est,
        price: item.price,
        platform: item.platform,
        status: 'active',
      })),
    )
    .returning();

  // Record realistic wasted & added events this month
  await db.insert(itemEvents).values([
    {
      userId,
      itemId: insertedItems[6].id,
      type: 'wasted',
      qty: 150,
      reason: 'Spoiled early',
      date: addDaysISO(today, -6),
      valueEstimate: 28,
    },
    {
      userId,
      itemId: insertedItems[4].id,
      type: 'wasted',
      qty: 200,
      reason: 'Expired',
      date: addDaysISO(today, -4),
      valueEstimate: 42,
    },
    {
      userId,
      itemId: insertedItems[0].id,
      type: 'added',
      qty: 1,
      reason: 'Zepto order',
      date: addDaysISO(today, -3),
      valueEstimate: 68,
    },
  ]);

  // Grocery orders history (shows Zepto Pass saving delivery fees!)
  await db.insert(groceryOrders).values([
    {
      userId,
      platform: 'Zepto',
      orderDate: addDaysISO(today, -2),
      total: 312,
      deliveryFee: 0,
      feeSaved: 35,
      itemCount: 5,
    },
    {
      userId,
      platform: 'Zepto',
      orderDate: addDaysISO(today, -6),
      total: 428,
      deliveryFee: 0,
      feeSaved: 35,
      itemCount: 6,
    },
    {
      userId,
      platform: 'Zepto',
      orderDate: addDaysISO(today, -11),
      total: 265,
      deliveryFee: 0,
      feeSaved: 35,
      itemCount: 4,
    },
    {
      userId,
      platform: 'Zepto',
      orderDate: addDaysISO(today, -15),
      total: 510,
      deliveryFee: 0,
      feeSaved: 35,
      itemCount: 7,
    },
    {
      userId,
      platform: 'Blinkit',
      orderDate: addDaysISO(today, -4),
      total: 456,
      deliveryFee: 25,
      feeSaved: 0,
      itemCount: 5,
    },
    {
      userId,
      platform: 'BigBasket',
      orderDate: addDaysISO(today, -12),
      total: 1290,
      deliveryFee: 0,
      feeSaved: 0,
      itemCount: 8,
    },
    {
      userId,
      platform: 'Instamart',
      orderDate: addDaysISO(today, -9),
      total: 340,
      deliveryFee: 29,
      feeSaved: 0,
      itemCount: 3,
    },
  ]);

  // Price history from past orders (last paid vs lowest paid across platforms)
  await db.insert(priceHistory).values([
    { userId, itemName: 'Amul Taaza Milk', normalizedName: 'milk', platform: 'Zepto', price: 68, qty: 1, unit: 'L', date: addDaysISO(today, -3) },
    { userId, itemName: 'Amul Taaza Milk', normalizedName: 'milk', platform: 'BigBasket', price: 64, qty: 1, unit: 'L', date: addDaysISO(today, -14) },
    { userId, itemName: 'Amul Taaza Milk', normalizedName: 'milk', platform: 'Blinkit', price: 70, qty: 1, unit: 'L', date: addDaysISO(today, -20) },
    { userId, itemName: 'Malai Paneer', normalizedName: 'paneer', platform: 'Blinkit', price: 92, qty: 200, unit: 'g', date: addDaysISO(today, -4) },
    { userId, itemName: 'Malai Paneer', normalizedName: 'paneer', platform: 'Zepto', price: 88, qty: 200, unit: 'g', date: addDaysISO(today, -16) },
    { userId, itemName: 'Aashirvaad Atta', normalizedName: 'atta', platform: 'BigBasket', price: 249, qty: 5, unit: 'kg', date: addDaysISO(today, -12) },
    { userId, itemName: 'Aashirvaad Atta', normalizedName: 'atta', platform: 'Blinkit', price: 265, qty: 5, unit: 'kg', date: addDaysISO(today, -35) },
    { userId, itemName: 'Toor Dal', normalizedName: 'toor dal', platform: 'Blinkit', price: 185, qty: 1, unit: 'kg', date: addDaysISO(today, -10) },
    { userId, itemName: 'Toor Dal', normalizedName: 'toor dal', platform: 'BigBasket', price: 172, qty: 1, unit: 'kg', date: addDaysISO(today, -28) },
    { userId, itemName: 'Fortune Sunflower Oil', normalizedName: 'sunflower oil', platform: 'Zepto', price: 152, qty: 1, unit: 'L', date: addDaysISO(today, -8) },
    { userId, itemName: 'Tomatoes', normalizedName: 'tomatoes', platform: 'BigBasket', price: 32, qty: 500, unit: 'g', date: addDaysISO(today, -4) },
    { userId, itemName: 'Tomatoes', normalizedName: 'tomatoes', platform: 'Zepto', price: 38, qty: 500, unit: 'g', date: addDaysISO(today, -11) },
  ]);

  return true;
}
