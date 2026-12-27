const REWA_PINCODES = {
  "486001": {
    area: "Civil Lines, Sirmour Chowk, Shilpi Plaza, Rewa City",
    sameDayCutoff: "7:00 PM",
    deliveryFee: 0
  },
  "486002": {
    area: "APS University, Narendra Nagar, Ratahara, Rewa",
    sameDayCutoff: "6:30 PM",
    deliveryFee: 0
  },
  "486003": {
    area: "Boda Bagh, Chorhata, Vindhya Vihar, Rewa",
    sameDayCutoff: "6:00 PM",
    deliveryFee: 49
  },
  "486005": {
    area: "Rewa Fort Area, Ghoghar, Venkat Road",
    sameDayCutoff: "6:30 PM",
    deliveryFee: 0
  },
  "486006": {
    area: "Saman, Urrahat, Rewa",
    sameDayCutoff: "6:00 PM",
    deliveryFee: 49
  }
};

const PRODUCTS = [
  {
    id: "crimson-love-12",
    name: "Crimson Love — 12 Red Roses Bouquet",
    category: "Roses",
    occasions: ["Anniversary", "Birthday", "Romance"],
    price: 599,
    originalPrice: 749,
    badge: "Bestseller in Rewa",
    deliveryTag: "2-Hour Delivery",
    rating: 4.9,
    reviews: 142,
    image: "/images/red-roses.svg",
    description: "12 farm-fresh velvety red roses hand-tied with eucalyptus greens and premium kraft-ribbon wrap."
  },
  {
    id: "sunshine-gerbera-mix",
    name: "Sunshine Wishes — Mixed Gerberas & Roses",
    category: "Bouquets",
    occasions: ["Birthday", "Congratulations", "Thank You"],
    price: 699,
    originalPrice: 849,
    badge: "Same-Day",
    deliveryTag: "2-Hour Delivery",
    rating: 4.8,
    reviews: 98,
    image: "/images/sunshine-mix.svg",
    description: "Vibrant yellow, orange, and pink gerberas paired with fresh white daisies to brighten any room."
  },
  {
    id: "royal-purple-orchids",
    name: "Royal Purple Orchids Elegance",
    category: "Exotic",
    occasions: ["Anniversary", "Congratulations", "Corporate"],
    price: 1099,
    originalPrice: 1299,
    badge: "Premium",
    deliveryTag: "Same-Day",
    rating: 4.9,
    reviews: 76,
    image: "/images/purple-orchids.svg",
    description: "6 exotic purple dendrobium orchid stems wrapped in pastel mesh with golden satin ribbon."
  },
  {
    id: "pastel-pink-lilies",
    name: "Blush Pink Oriental Lilies & Roses",
    category: "Lilies",
    occasions: ["Birthday", "Anniversary", "Sympathy"],
    price: 1249,
    originalPrice: 1499,
    badge: "Chef's Choice",
    deliveryTag: "Same-Day",
    rating: 4.9,
    reviews: 64,
    image: "/images/pink-lilies.svg",
    description: "Fragrant pink oriental lilies combined with soft pink roses in a classic glass-friendly wrap."
  },
  {
    id: "roses-chocolate-combo",
    name: "10 Red Roses & Ferrero Rocher Combo",
    category: "Combos",
    occasions: ["Birthday", "Anniversary", "Romance"],
    price: 1199,
    originalPrice: 1399,
    badge: "Midnight Ready",
    deliveryTag: "2-Hour Delivery",
    rating: 5.0,
    reviews: 184,
    image: "/images/roses-combo.svg",
    description: "10 fresh red roses paired with a 16-piece Ferrero Rocher box and a complimentary message card."
  },
  {
    id: "serene-white-carnations",
    name: "Pure Serenity — White Carnations Basket",
    category: "Baskets",
    occasions: ["Sympathy", "Thank You", "Get Well Soon"],
    price: 899,
    originalPrice: 1049,
    badge: "Handcrafted",
    deliveryTag: "Same-Day",
    rating: 4.8,
    reviews: 53,
    image: "/images/white-basket.svg",
    description: "15 pristine white carnations arranged in a woven cane basket with fresh seasonal fillers."
  },
  {
    id: "roses-chocolate-cake",
    name: "12 Red Roses & Chocolate Truffle Cake (500g)",
    category: "Flower & Cake",
    occasions: ["Birthday", "Anniversary", "Romance"],
    price: 1299,
    originalPrice: 1549,
    badge: "Most Popular Combo",
    deliveryTag: "2-Hour Delivery",
    rating: 4.9,
    reviews: 128,
    image: "/images/roses-cake-combo.svg",
    description: "12 fresh red roses bouquet paired with a rich 500g eggless chocolate truffle cake for Rewa celebrations."
  },
  {
    id: "mixed-bouquet-butterscotch",
    name: "Sunshine Bouquet & Butterscotch Cake (500g)",
    category: "Flower & Cake",
    occasions: ["Birthday", "Congratulations", "Thank You"],
    price: 1199,
    originalPrice: 1449,
    badge: "Birthday Special",
    deliveryTag: "2-Hour Delivery",
    rating: 4.8,
    reviews: 89,
    image: "/images/butterscotch-combo.svg",
    description: "Colorful mixed gerbera & rose bouquet with a fresh 500g eggless butterscotch crunch cake."
  },
  {
    id: "chocolate-truffle-cake",
    name: "Rich Chocolate Truffle Cake (500g Eggless)",
    category: "Cakes",
    occasions: ["Birthday", "Anniversary", "Congratulations"],
    price: 649,
    originalPrice: 799,
    badge: "100% Eggless",
    deliveryTag: "2-Hour Delivery",
    rating: 4.9,
    reviews: 112,
    image: "/images/chocolate-cake.svg",
    description: "Moist, freshly baked 500g eggless chocolate truffle cake topped with dark chocolate ganache."
  }
];

const ADDONS = [
  { id: "eggless-chocolate-cake", name: "Eggless Chocolate Cake (500g)", price: 549 },
  { id: "eggless-butterscotch-cake", name: "Eggless Butterscotch Cake (500g)", price: 499 },
  { id: "greeting-card", name: "Handwritten Premium Greeting Card", price: 49 },
  { id: "dairy-milk-silk", name: "Cadbury Dairy Milk Silk (150g)", price: 199 },
  { id: "glass-vase", name: "Clear Cylindrical Glass Vase", price: 299 }
];

module.exports = {
  REWA_PINCODES,
  PRODUCTS,
  ADDONS
};
