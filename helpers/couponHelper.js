const Coupon = require('../models/couponSchema');
const User = require('../models/userSchema');

/**
 * Decrement or remove a coupon usage entry on the user's `couponApplied` array.
 */
async function decrementUserCouponUsage(userId, couponId) {
    const normalizedUserId = userId && userId._id ? userId._id : userId;
    if (!normalizedUserId || !couponId) return;

    const user = await User.findById(normalizedUserId);
    if (!user || !Array.isArray(user.couponApplied)) return;

    const idx = user.couponApplied.findIndex(
        (entry) => entry.couponId && entry.couponId.toString() === couponId.toString()
    );
    if (idx === -1) return;

    user.couponApplied[idx].usedCount -= 1;
    if (user.couponApplied[idx].usedCount <= 0) {
        user.couponApplied.splice(idx, 1);
    }
    await user.save();
}

/**
 * Validate an applied coupon against the database and clean up stale session/user
 * references if the coupon was deleted, deactivated, or expired.
 */
async function validateAndCleanAppliedCoupon(req, submittedCouponCode, userId) {
    const sessionCode = req.session && req.session.appliedCoupon ? req.session.appliedCoupon.couponCode : '';
    const sessionCouponId = req.session && req.session.appliedCoupon ? req.session.appliedCoupon.couponId : null;
    const rawCode = submittedCouponCode || sessionCode || '';
    const normalizedCode = String(rawCode).trim().toUpperCase();

    if (!normalizedCode) {
        return {
            valid: true,
            coupon: null,
            couponRemoved: false,
            message: '',
        };
    }

    const coupon = await Coupon.findOne({ couponCode: normalizedCode });
    const isExpired = coupon && coupon.expirationDate && new Date(coupon.expirationDate) < new Date();

    if (!coupon || !coupon.isActive || isExpired) {
        if (req.session && req.session.appliedCoupon) {
            delete req.session.appliedCoupon;
        }

        const targetCouponId = (coupon && coupon._id) || sessionCouponId;
        await decrementUserCouponUsage(userId, targetCouponId);

        const reasonText = !coupon
            ? `The coupon "${normalizedCode}" has been deleted by admin and removed from your order.`
            : `The coupon "${normalizedCode}" is no longer active or has expired and has been removed from your order.`;

        return {
            valid: false,
            coupon: null,
            couponRemoved: true,
            message: reasonText,
        };
    }

    return {
        valid: true,
        coupon,
        couponRemoved: false,
        message: '',
    };
}

module.exports = {
    decrementUserCouponUsage,
    validateAndCleanAppliedCoupon,
};
