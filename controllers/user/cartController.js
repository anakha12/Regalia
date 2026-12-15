
const Address = require('../../models/addressSchema');
const Product = require('../../models/productSchema');
const Cart = require('../../models/cartSchema');
const session = require('express-session');
const Coupon = require("../../models/couponSchema");
const nodemailer = require('nodemailer');
const bcrypt = require('bcrypt');

const User=require('../../models/userSchema');
const Category=require('../../models/categorySchema');
const { checkProductAvailability, checkCartAvailability } = require('../../helpers/availabilityCheck');
const { validateAndCleanAppliedCoupon } = require('../../helpers/couponHelper');

const env= require('dotenv').config();


const addToCart = async (req, res) => {
    try {
        const sessionUser = req.session.user;
        if (!sessionUser) {
            return res.redirect('/login'); 
        }
        const userId = sessionUser._id || sessionUser;
       
        let  { productId, quantity } = req.body;
        quantity = quantity ? parseInt(quantity, 10) : 1;
        const product = await Product.findById(productId).populate('category');
        const availability = checkProductAvailability(product);
        if (!availability.available) {
            const statusCode = availability.reason === 'not_found' ? 404 : 400;
            return res.status(statusCode).json({
                success: false,
                blocked: availability.blocked,
                error: availability.message,
                message: availability.message,
            });
        }

        if (product.quantity <= 0) {
            return res.status(400).json({
                success: false,
                error: 'This product is out of stock.',
                message: 'This product is out of stock.',
            });
        }

        if ( isNaN(quantity) || quantity <= 0) {
            console.error('Invalid price or quantity');
            return res.status(400).json({ success: false, error: 'Invalid quantity', message: 'Invalid quantity' });
        }

        let cart = await Cart.findOne({ userId });
        if (!cart) {
            cart = new Cart({
                userId,
                items: []
            });
        }

        const existingItem = cart.items.find(item => item.productId.toString() === productId);
      
        if (existingItem) {
            existingItem.quantity += parseInt(quantity, 10);
            existingItem.totalPrice = existingItem.quantity * product.salePrice;
        } else {
            cart.items.push({
                productId,
                quantity: parseInt(quantity, 10),
                price: product.salePrice,
                totalPrice: parseInt(quantity, 10) * product.salePrice,
                status: 'placed',
                CancellationReason: 'none'
            });
        }

        await cart.save();
        return res.status(200).json({ success: true, message: 'Product added successfully' });
        
    } catch (error) {
        console.error('Error adding to cart:', error);
        return res.status(500).json({ success: false, error: 'Internal server error', message: 'Internal server error' });
    }
};

const getCart = async (req, res) => {
    try {
        const sessionUser = req.session.user;
        if (!sessionUser) {
            return res.redirect('/login');
        }
        const userId = sessionUser._id || sessionUser;

        const user = await User.findById(userId);

        const cart = await Cart.findOne({ userId }).populate({
            path: 'items.productId',
            select: 'productName salePrice productImage category',
            populate: {
                path: 'category',
                select: 'name',
            },
        });

        const items = cart && cart.items.length > 0
            ? cart.items.filter(item => item.productId)
            : [];
        const subtotal = items.reduce((sum, item) => sum + item.totalPrice, 0);
        const total = subtotal;

        res.render('cart', {
            user,
            items,
            subtotal,
            total,
        });
    } catch (error) {
        console.error('Error fetching cart:', error);
        res.status(500).send('Failed to load cart');
    }
};

const removeFromCart = async (req, res) => {
    try {
        const sessionUser = req.session.user;
        const productId = req.params.productId; 

        if (!sessionUser) {
            return res.redirect('/login');
        }
        const userId = sessionUser._id || sessionUser;
        const cart = await Cart.findOne({ userId });

        if (!cart) {
            return res.status(404).send('Cart not found');
        }

        cart.items = cart.items.filter(item => item.productId.toString() !== productId); // Remove by productId

        await cart.save();

        res.redirect('/cart');
    } catch (error) {
        console.error('Error removing product from cart:', error);
        res.status(500).send('Failed to remove product');
    }
};
const changeQuantity = async (req, res) => {
    const { productId } = req.params;
    const { quantity } = req.body;  
    const sessionUser = req.session.user;
    if (!sessionUser) {
        return res.status(401).json({ message: 'Unauthorized' });
    }
    const userId = sessionUser._id || sessionUser;
  
    const cart = await Cart.findOne({ userId });
    
    if (!cart) {
        return res.status(404).json({ message: 'Cart not found' });
    }

   
    const cartItem = cart.items.find(item => item.productId.toString() === productId);
    
    if (!cartItem) {
        return res.status(404).json({ message: 'Item not found in cart' });
    }

  
    const product = await Product.findById(productId).populate('category');
    const availability = checkProductAvailability(product);
    if (!availability.available) {
        return res.status(400).json({
            success: false,
            blocked: availability.blocked,
            message: availability.message,
        });
    }
    const salePrice = product.salePrice; 

   
    cartItem.quantity = quantity;
    cartItem.totalPrice = salePrice * quantity;  

  
    await cart.save();

   
    const cartTotal = cart.items.reduce((total, item) => {
        return total + item.totalPrice; 
    }, 0);

    
    res.json({
        success: true,
        itemTotalPrice: cartItem.totalPrice,  
        cartTotal: cartTotal,               
    });
};
const Checkout = async (req, res) => {
    try {
        const sessionUser = req.session.user;
        if (!sessionUser) {
            return res.redirect('/login');
        }
        const userId = sessionUser._id || sessionUser; 
        let coupons = req.session.appliedCoupon || null;
        let couponNotice = null;

        if (coupons) {
            const couponCheck = await validateAndCleanAppliedCoupon(req, coupons.couponCode, userId);
            if (!couponCheck.valid) {
                coupons = null;
                couponNotice = couponCheck.message;
            }
        }
        console.log(coupons);

        const availability = await checkCartAvailability(userId);
        if (availability.empty) {
            return res.redirect('/shop');
        }
        if (availability.blocked) {
            req.flash('error', availability.message);
            return res.redirect('/cart');
        }
        const cart = availability.cart;

        const user = await User.findById(userId); 
        const addressData = await Address.findOne({ userId }).lean(); 

        const regularPriceTotal = cart.items.reduce((total, item) => {
            const regularPrice = item.productId.regularPrice || 0; 
            return total + (regularPrice * item.quantity); 
        }, 0);
        let cartTotal=cart.items.reduce((total, item) => total + item.totalPrice, 0);
        if(coupons)cartTotal-=coupons.discount;
        const offer=regularPriceTotal-cartTotal;
        if(cartTotal<500){
            deliveryCharge=50;
            cartTotal+=50
        }else{
            deliveryCharge=0;
        }
       
        
        res.render('checkout', {
            user,
            cartItems: cart.items,
            userAddresses: addressData ? addressData.address : [],
            subtotal: regularPriceTotal, 
            cartTotal:cartTotal,
            deliveryCharge,
            offer,
            coupons,
            couponNotice,
        });
    } catch (error) {
        console.error('Error fetching cart or user data:', error);
        res.status(500).send('Server error');
    }
};

const getCartCount = async (req, res) => {
    try {
        const sessionUser = req.session.user; 
        if (!sessionUser) {
            return res.json({ count: 0 });
        }
        const userId = sessionUser._id || sessionUser;

        const cart = await Cart.findOne({ userId });
        const totalCount = cart 
            ? cart.items.reduce((total, item) => total + item.quantity, 0) 
            : 0;

        res.json({ count: totalCount });
    } catch (error) {
        console.error("Error fetching cart count:", error);
        res.status(500).json({ count: 0 });
    }
};


const checkCartStatus = async (req, res) => {
    try {
        const sessionUser = req.session.user;
        if (!sessionUser) {
            return res.status(401).json({ success: false, message: 'Please login to continue.' });
        }
        const userId = sessionUser._id || sessionUser;
        const result = await checkCartAvailability(userId);
        if (!result.valid) {
            return res.json({
                success: false,
                empty: result.empty,
                blocked: result.blocked,
                couponRemoved: false,
                message: result.message,
            });
        }

        const submittedCouponCode = req.query.couponCode || '';
        if (submittedCouponCode || req.session.appliedCoupon) {
            const couponCheck = await validateAndCleanAppliedCoupon(req, submittedCouponCode, userId);
            if (!couponCheck.valid) {
                return res.json({
                    success: false,
                    empty: false,
                    blocked: false,
                    couponRemoved: true,
                    message: couponCheck.message,
                });
            }
        }

        return res.json({
            success: true,
            empty: false,
            blocked: false,
            couponRemoved: false,
            message: '',
        });
    } catch (error) {
        console.error('Error checking cart availability:', error);
        return res.status(500).json({ success: false, message: 'Unable to validate cart items.' });
    }
};


module.exports= {
   
    addToCart,
    getCart,
    removeFromCart,
    changeQuantity,
    Checkout,
    getCartCount,
    checkCartStatus,
}