import React from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { NavigationContainer, DefaultTheme } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import { AuthProvider, useAuth } from './src/auth/AuthContext';
import { LoginScreen } from './src/screens/LoginScreen';
import { MembershipGate } from './src/screens/MembershipGate';
import { FeedScreen } from './src/screens/FeedScreen';
import { ProductDetailScreen } from './src/screens/ProductDetailScreen';
import { OrderQuoteScreen } from './src/screens/OrderQuoteScreen';
import { CheckoutScreen } from './src/screens/CheckoutScreen';
import { OrdersScreen } from './src/screens/OrdersScreen';
import { OrderDetailScreen } from './src/screens/OrderDetailScreen';
import { SellScreen } from './src/screens/SellScreen';
import { ProfileScreen } from './src/screens/ProfileScreen';
import { SupportScreen } from './src/screens/SupportScreen';
import { PrivateProfileScreen } from './src/screens/PrivateProfileScreen';
import { DriverTripsScreen } from './src/screens/DriverTripsScreen';
import { DriverStopDetailScreen } from './src/screens/DriverStopDetailScreen';
import type { DriverStackParamList, FeedStackParamList, OrdersStackParamList, ProfileStackParamList } from './src/navigation/types';
import { colors } from './src/theme';
import { memberAccess } from '@local2hand/shared';

const Tab = createBottomTabNavigator();
const FeedStack = createNativeStackNavigator<FeedStackParamList>();
const OrdersStack = createNativeStackNavigator<OrdersStackParamList>();
const ProfileStack = createNativeStackNavigator<ProfileStackParamList>();
const DriverStack = createNativeStackNavigator<DriverStackParamList>();

const navTheme = {
  ...DefaultTheme,
  colors: {
    ...DefaultTheme.colors,
    background: colors.bg,
    primary: colors.green,
    card: colors.card,
    text: colors.ink,
    border: colors.line,
  },
};

function FeedNavigator() {
  return (
    <FeedStack.Navigator>
      <FeedStack.Screen name="FeedList" component={FeedScreen} options={{ title: 'ฟีดซื้อของ' }} />
      <FeedStack.Screen name="ProductDetail" component={ProductDetailScreen} options={{ title: 'รายละเอียดสินค้า' }} />
      <FeedStack.Screen name="OrderQuote" component={OrderQuoteScreen} options={{ title: 'สรุปคำสั่งซื้อ' }} />
      <FeedStack.Screen name="Checkout" component={CheckoutScreen} options={{ title: 'ชำระเงิน' }} />
    </FeedStack.Navigator>
  );
}

function OrdersNavigator() {
  return (
    <OrdersStack.Navigator>
      <OrdersStack.Screen name="OrdersHome" component={OrdersScreen} options={{ title: 'รายการของฉัน' }} />
      <OrdersStack.Screen name="OrderDetail" component={OrderDetailScreen} options={{ title: 'ประวัติการซื้อขาย' }} />
      <OrdersStack.Screen name="Checkout" component={CheckoutScreen} options={{ title: 'ชำระเงิน' }} />
      <OrdersStack.Screen name="Support" component={SupportScreen} options={{ title: 'ติดต่อ Local2Hand' }} />
    </OrdersStack.Navigator>
  );
}

function DriverNavigator() {
  return (
    <DriverStack.Navigator>
      <DriverStack.Screen name="DriverTrips" component={DriverTripsScreen} options={{ title: 'โหมดคนขับ EV' }} />
      <DriverStack.Screen name="DriverStop" component={DriverStopDetailScreen} options={{ title: 'จุดแวะ' }} />
    </DriverStack.Navigator>
  );
}

function ProfileNavigator() {
  return (
    <ProfileStack.Navigator>
      <ProfileStack.Screen name="ProfileHome" component={ProfileScreen} options={{ title: 'โปรไฟล์ของฉัน' }} />
      <ProfileStack.Screen name="PrivateProfile" component={PrivateProfileScreen} options={{ title: 'ข้อมูลส่วนตัว' }} />
      <ProfileStack.Screen name="Support" component={SupportScreen} options={{ title: 'ติดต่อ Local2Hand' }} />
    </ProfileStack.Navigator>
  );
}

function Home() {
  const { ready, registrationHold, user, profile } = useAuth();
  const showDriver = Boolean(profile?.roles.includes('driver') || profile?.roles.includes('admin'));
  if (!ready || registrationHold) {
    return (
      <View style={styles.splash}>
        <ActivityIndicator color={colors.green} size="large" />
      </View>
    );
  }
  if (!user) return <LoginScreen />;
  if (memberAccess(profile) !== 'app') return <MembershipGate />;
  return (
    <NavigationContainer theme={navTheme}>
      <Tab.Navigator
        screenOptions={({ route }) => ({
          headerStyle: { backgroundColor: colors.card },
          headerTintColor: colors.ink,
          tabBarActiveTintColor: colors.greenDark,
          tabBarInactiveTintColor: colors.muted,
          tabBarStyle: { backgroundColor: colors.card, height: 64, paddingBottom: 8, paddingTop: 6 },
          tabBarIcon: ({ color, size }) => {
            const name = route.name === 'Feed'
              ? 'home'
              : route.name === 'Orders'
                ? 'receipt'
                : route.name === 'Sell'
                  ? 'add-circle'
                  : route.name === 'Driver'
                    ? 'car'
                    : 'person';
            return <Ionicons name={name} color={color} size={size} />;
          },
        })}
      >
        <Tab.Screen name="Feed" component={FeedNavigator} options={{ title: 'ฟีดซื้อของ', headerShown: false }} />
        <Tab.Screen name="Orders" component={OrdersNavigator} options={{ title: 'รายการของฉัน', headerShown: false }} />
        <Tab.Screen name="Sell" component={SellScreen} options={{ title: 'ลงขายสินค้า' }} />
        {showDriver ? (
          <Tab.Screen name="Driver" component={DriverNavigator} options={{ title: 'โหมดคนขับ EV', headerShown: false }} />
        ) : null}
        <Tab.Screen name="Profile" component={ProfileNavigator} options={{ title: 'โปรไฟล์ของฉัน', headerShown: false }} />
      </Tab.Navigator>
    </NavigationContainer>
  );
}

export function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <AuthProvider>
        <Home />
      </AuthProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  splash: { alignItems: 'center', backgroundColor: colors.bg, flex: 1, justifyContent: 'center' },
});
