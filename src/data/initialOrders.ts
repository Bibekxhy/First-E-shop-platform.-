import { CustomerOrder } from '../types/store';

const now = Date.now();
const hoursAgo = (h: number) => new Date(now - h * 60 * 60 * 1000).toISOString();

export const INITIAL_SAMPLE_ORDERS: CustomerOrder[] = [
  {
    id: "ord-1007",
    orderNumber: 7,
    customerNumber: "NP-314035",
    customerName: "Sample Customer 7",
    phone: "9800000007",
    district: "Kathmandu",
    municipality: "Kathmandu Metropolitan City",
    wardNo: "1",
    totalPrice: 1890,
    status: "completed",
    assignedRider: "Delivery Rider (Rohan)",
    serviceNotes: ["Order verified by desk", "Delivered successfully by rider"],
    createdAt: hoursAgo(2),
    deliveredAt: hoursAgo(1),
    items: [
      {
        productId: "item-dr-2",
        name: "Classic Minimalist Slip Dress",
        imageUrl: "https://images.unsplash.com/photo-1596755094514-f87e34085b2c?auto=format&fit=crop&w=400&q=80",
        price: 1890,
        quantity: 1,
        selectedSize: "M",
        category: "shirt"
      }
    ]
  },
  {
    id: "ord-1006",
    orderNumber: 6,
    customerNumber: "NP-244618",
    customerName: "Sample Customer 6",
    phone: "9800000006",
    district: "Kathmandu",
    municipality: "Kathmandu Metropolitan City",
    wardNo: "3",
    totalPrice: 2450,
    status: "completed",
    assignedRider: "Delivery Rider (Sanjay)",
    serviceNotes: ["Customer confirmed delivery address", "Cash on delivery paid"],
    createdAt: hoursAgo(4),
    deliveredAt: hoursAgo(3),
    items: [
      {
        productId: "item-sh-1",
        name: "Retro High-Top Basketball Sneakers",
        imageUrl: "https://images.unsplash.com/photo-1542291026-7eec264c27ff?auto=format&fit=crop&w=400&q=80",
        price: 2450,
        quantity: 1,
        selectedSize: "42",
        category: "shoes"
      }
    ]
  },
  {
    id: "ord-1005",
    orderNumber: 5,
    customerNumber: "NP-123456",
    customerName: "Ramesh",
    phone: "9800000005",
    district: "Lalitpur",
    municipality: "Lalitpur Metropolitan City",
    wardNo: "5",
    totalPrice: 980,
    status: "cancelled",
    serviceNotes: ["Customer cancelled: ordered duplicate size"],
    createdAt: hoursAgo(6),
    cancelledAt: hoursAgo(5),
    items: [
      {
        productId: "item-ts-1",
        name: "Vintage Washed Oversized Tee",
        imageUrl: "https://images.unsplash.com/photo-1521572267360-ee0c2909d518?auto=format&fit=crop&w=400&q=80",
        price: 980,
        quantity: 1,
        selectedSize: "L",
        category: "shirt"
      }
    ]
  },
  {
    id: "ord-1004",
    orderNumber: 4,
    customerNumber: "NP-481920",
    customerName: "Pooja Sharma",
    phone: "9800000004",
    district: "Bhaktapur",
    municipality: "Bhaktapur Municipality",
    wardNo: "2",
    totalPrice: 1750,
    status: "completed",
    createdAt: hoursAgo(9),
    deliveredAt: hoursAgo(8),
    items: [
      {
        productId: "item-dr-1",
        name: "A-Line Flowing Midi Dress",
        imageUrl: "https://images.unsplash.com/photo-1518049362265-d5b2a6467637?auto=format&fit=crop&w=400&q=80",
        price: 1750,
        quantity: 1,
        selectedSize: "M",
        category: "shirt"
      }
    ]
  },
  {
    id: "ord-1003",
    orderNumber: 3,
    customerNumber: "NP-772190",
    customerName: "Anil Thapa",
    phone: "9800000003",
    district: "Kathmandu",
    municipality: "Kathmandu Metropolitan City",
    wardNo: "10",
    totalPrice: 2100,
    status: "completed",
    createdAt: hoursAgo(13),
    deliveredAt: hoursAgo(12),
    items: [
      {
        productId: "item-pnt-1",
        name: "Slim-Fit Selvedge Denim Jeans",
        imageUrl: "https://images.unsplash.com/photo-1542272604-780c96856484?auto=format&fit=crop&w=400&q=80",
        price: 2100,
        quantity: 1,
        selectedSize: "32",
        category: "pants"
      }
    ]
  },
  {
    id: "ord-1002",
    orderNumber: 2,
    customerNumber: "NP-554433",
    customerName: "Suman Shrestha",
    phone: "9800000002",
    district: "Lalitpur",
    municipality: "Lalitpur Metropolitan City",
    wardNo: "4",
    totalPrice: 2200,
    status: "completed",
    createdAt: hoursAgo(17),
    deliveredAt: hoursAgo(16),
    items: [
      {
        productId: "item-sh-2",
        name: "Minimalist Leather Low-Tops",
        imageUrl: "https://images.unsplash.com/photo-1549298916-b41d501d3772?auto=format&fit=crop&w=400&q=80",
        price: 2200,
        quantity: 1,
        selectedSize: "41",
        category: "shoes"
      }
    ]
  },
  {
    id: "ord-1001",
    orderNumber: 1,
    customerNumber: "NP-112233",
    customerName: "Bikash Gurung",
    phone: "9800000001",
    district: "Kathmandu",
    municipality: "Kathmandu Metropolitan City",
    wardNo: "7",
    totalPrice: 1150,
    status: "completed",
    createdAt: hoursAgo(21),
    deliveredAt: hoursAgo(20),
    items: [
      {
        productId: "item-ts-2",
        name: "Heavyweight Boxy Fit Tee",
        imageUrl: "https://images.unsplash.com/photo-1521572267360-ee0c2909d518?auto=format&fit=crop&w=400&q=80",
        price: 1150,
        quantity: 1,
        selectedSize: "XL",
        category: "shirt"
      }
    ]
  }
];
