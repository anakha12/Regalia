const Order = require('../models/orderSchema');
const Product = require('../models/productSchema');
const Wallet = require('../models/walletSchema');

/**
 * Credit a user's wallet, creating the wallet document if it does not yet exist.
 */
async function creditWallet(userId, amount, description) {
    const numericAmount = Number(amount || 0);
    if (numericAmount <= 0) return;

    const normalizedUserId = userId && userId._id ? userId._id : userId;
    let userWallet = await Wallet.findOne({ userId: normalizedUserId });
    if (!userWallet) {
        userWallet = new Wallet({
            userId: normalizedUserId,
            totalAmount: 0,
            transaction: [],
        });
    }

    userWallet.totalAmount += numericAmount;
    userWallet.transaction.push({
        amount: numericAmount,
        description,
        type: 'credit',
    });

    await userWallet.save();
}

/**
 * Calculate the exact refund amount for cancelling `orderedItem` without
 * mutating `order.totalPrice`, `order.deliveryCharge`, or `order.couponApplied` to zero.
 */
function calculateCancellationRefund(order, orderedItem) {
    const items = order.Ordereditems || [];
    const activeItems = items.filter(
        (item) => item.status !== 'Cancelled' && item.status !== 'Returned'
    );
    const activeItemsCount = activeItems.length;

    const priorRefunded = items.reduce((sum, item) => {
        if (item.status === 'Cancelled' || item.status === 'Returned') {
            return sum + Number(item.refundedAmount || 0);
        }
        return sum;
    }, 0);

    const remainingPayable = Math.max(0, Number(order.totalPrice || 0) - priorRefunded);

    if (activeItemsCount <= 1) {
        return remainingPayable;
    }

    const itemNetPrice = Number(orderedItem.price || 0);
    const coupon = order.couponApplied;
    const couponAmount = coupon ? Number(coupon.couponAmount || 0) : 0;
    const purchaseAmount = coupon ? Number(coupon.purchaseAmount || 0) : 0;

    const remainingActiveItemsTotal =
        activeItems.reduce((sum, item) => sum + Number(item.price || 0), 0) - itemNetPrice;

    const priorCancelledItemsPrice = items.reduce((sum, item) => {
        if (item.status === 'Cancelled') {
            return sum + Number(item.price || 0);
        }
        return sum;
    }, 0);
    const couponAlreadyClawedBack = priorCancelledItemsPrice > priorRefunded;

    if (couponAmount > 0 && !couponAlreadyClawedBack && remainingActiveItemsTotal < purchaseAmount) {
        return Math.max(0, Math.min(remainingPayable, itemNetPrice - couponAmount));
    }

    return Math.max(0, Math.min(remainingPayable, itemNetPrice));
}

/**
 * Cancel a single item inside an order, issue a wallet refund if paid,
 * restore stock, and update overall order status only when all items are cancelled.
 * Preserves original order amounts (`totalPrice`, `deliveryCharge`, `couponApplied`, etc.).
 */
async function cancelOrderItem(orderId, productId) {
    const order = await Order.findById(orderId).populate('couponApplied');
    if (!order) {
        return { ok: false, status: 404, message: 'Order not found.' };
    }

    const orderedItem = order.Ordereditems.find(
        (item) => item.product && item.product.toString() === String(productId)
    );
    if (!orderedItem) {
        return { ok: false, status: 404, message: 'Item not found in order.' };
    }

    if (orderedItem.status === 'Cancelled') {
        return { ok: false, status: 400, message: 'Item is already cancelled.' };
    }

    if (order.paymentStatus === 'Success') {
        const refundAmount = calculateCancellationRefund(order, orderedItem);
        const description = `Refund for canceled item: ${orderedItem.name}`;
        await creditWallet(order.userId, refundAmount, description);
        orderedItem.refundedAmount = refundAmount;
    }

    orderedItem.status = 'Cancelled';

    const allCancelled = order.Ordereditems.every((item) => item.status === 'Cancelled');
    if (allCancelled) {
        order.status = 'Cancelled';
    }

    await order.save();

    const product = await Product.findById(productId);
    if (product) {
        product.quantity += orderedItem.quantity;
        await product.save();
    }

    return { ok: true, order };
}

/**
 * Derive an accurate overall order status from its items so legacy/partial
 * cancellations reflect correctly even if `order.status` was not updated in DB.
 */
function getEffectiveOrderStatus(order) {
    if (!order) return 'Pending';
    const items = order.Ordereditems || [];
    if (items.length === 0) {
        return order.status || 'Pending';
    }

    const statuses = items.map((item) => item.status || 'Pending');
    if (statuses.every((s) => s === 'Cancelled')) {
        return 'Cancelled';
    }
    if (statuses.every((s) => s === 'Returned')) {
        return 'Returned';
    }
    if (statuses.every((s) => s === 'Delivered')) {
        return 'Delivered';
    }

    const priority = {
        Cancelled: 0,
        Returned: 0,
        Pending: 1,
        Placed: 2,
        Processing: 3,
        Shipped: 4,
        'Out for Delivery': 5,
        Delivered: 6,
    };

    return statuses.reduce(
        (best, curr) => ((priority[curr] || 0) > (priority[best] || 0) ? curr : best),
        statuses[0]
    );
}

/**
 * Compute active (non-cancelled, non-returned) net revenue for an order.
 * Returns 0 if the order is fully cancelled/returned or payment failed.
 */
function getNetActiveOrderRevenue(order) {
    if (!order || order.paymentStatus === 'Failed' || order.status === 'Cancelled') {
        return 0;
    }

    const items = order.Ordereditems || [];
    const activeItems = items.filter(
        (item) => item.status !== 'Cancelled' && item.status !== 'Returned'
    );
    if (activeItems.length === 0) {
        return 0;
    }

    const inactiveAmount = items.reduce((sum, item) => {
        if (item.status === 'Cancelled' || item.status === 'Returned') {
            const refunded = Number(item.refundedAmount || 0);
            return sum + (refunded > 0 ? refunded : Number(item.price || 0));
        }
        return sum;
    }, 0);

    const orderTotal = Number(order.totalPrice || 0);
    if (orderTotal > 0) {
        return Math.max(0, orderTotal - inactiveAmount);
    }

    return activeItems.reduce(
        (sum, item) => sum + (Number(item.price) || Number(item.totalPrice) || 0),
        0
    );
}

module.exports = {
    creditWallet,
    calculateCancellationRefund,
    cancelOrderItem,
    getEffectiveOrderStatus,
    getNetActiveOrderRevenue,
};
