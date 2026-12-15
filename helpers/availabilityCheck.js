const Cart = require('../models/cartSchema');

/**
 * Check whether a populated Product document is available for purchase.
 * Expects `product.category` to be populated (or null if missing).
 */
function checkProductAvailability(product) {
    if (!product) {
        return {
            available: false,
            blocked: true,
            reason: 'not_found',
            message: 'This product is no longer available.',
        };
    }

    if (product.isBlocked) {
        return {
            available: false,
            blocked: true,
            reason: 'product_blocked',
            message: `This product ("${product.productName}") is blocked by admin.`,
        };
    }

    if (!product.category || !product.category.isListed) {
        const categoryName = product.category && product.category.name ? ` ("${product.category.name}")` : '';
        return {
            available: false,
            blocked: true,
            reason: 'category_blocked',
            message: `This category${categoryName} is blocked by admin.`,
        };
    }

    return {
        available: true,
        blocked: false,
        reason: null,
        message: '',
    };
}

/**
 * Validate all items currently in the user's cart for blocked products or categories.
 */
async function checkCartAvailability(userId) {
    const normalizedUserId = userId && userId._id ? userId._id : userId;
    const cart = await Cart.findOne({ userId: normalizedUserId }).populate({
        path: 'items.productId',
        populate: {
            path: 'category',
        },
    });

    if (!cart || !cart.items || cart.items.length === 0) {
        return {
            valid: false,
            empty: true,
            blocked: false,
            message: 'Your cart is empty.',
            blockedItems: [],
            cart: null,
        };
    }

    const blockedItems = [];
    for (const item of cart.items) {
        const result = checkProductAvailability(item.productId);
        if (!result.available) {
            blockedItems.push({
                productId: item.productId ? item.productId._id : null,
                productName: item.productId ? item.productId.productName : 'Unavailable product',
                categoryName: item.productId && item.productId.category ? item.productId.category.name : null,
                reason: result.reason,
                message: result.message,
            });
        }
    }

    if (blockedItems.length > 0) {
        const message =
            blockedItems.length === 1
                ? blockedItems[0].message
                : `Some products or categories in your cart are blocked by admin: ${blockedItems
                      .map((entry) =>
                          entry.reason === 'category_blocked' && entry.categoryName
                              ? `${entry.productName} (Category: ${entry.categoryName})`
                              : entry.productName
                      )
                      .join(', ')}.`;

        return {
            valid: false,
            empty: false,
            blocked: true,
            message,
            blockedItems,
            cart,
        };
    }

    return {
        valid: true,
        empty: false,
        blocked: false,
        message: '',
        blockedItems: [],
        cart,
    };
}

module.exports = {
    checkProductAvailability,
    checkCartAvailability,
};
