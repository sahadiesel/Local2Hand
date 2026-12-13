export type FeedStackParamList = {
  FeedList: undefined;
  ProductDetail: { productId: string };
  OrderQuote: { productId: string };
  Checkout: { orderId: string };
};

export type OrdersStackParamList = {
  OrdersHome: undefined;
  Checkout: { orderId: string };
  OrderDetail: { orderId: string };
};

export type ProfileStackParamList = {
  ProfileHome: undefined;
  PrivateProfile: undefined;
};

export type DriverStackParamList = {
  DriverTrips: undefined;
  DriverStop: { tripId: string; sequence: number };
};
