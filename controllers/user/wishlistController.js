const Address = require('../../models/addressSchema');
const Product = require('../../models/productSchema');
const Cart = require('../../models/cartSchema');
const Wishlist = require('../../models/wishlistSchema');
const session = require('express-session');

const nodemailer = require('nodemailer');
const bcrypt = require('bcrypt');

const User=require('../../models/userSchema');
const Category=require('../../models/categorySchema');
const { checkProductAvailability } = require('../../helpers/availabilityCheck');

const env= require('dotenv').config();


const addToWishlist = async (req, res) => {
    try {
        const { productId } = req.body;
        if (!productId) {
            return res.status(400).send('Product ID is required');
        }
        const sessionUser = req.session.user;
        if (!sessionUser) {
            return res.status(401).send('Please login to add items to your wishlist');
        }
        const userId = sessionUser._id || sessionUser;

        const product = await Product.findById(productId).populate('category');
        const availability = checkProductAvailability(product);
        if (!availability.available) {
            return res.status(400).send(availability.message);
        }

        let wishlist = await Wishlist.findOne({ userId });
        if (!wishlist) {
            wishlist = new Wishlist({ userId, products: [] });
        }
        const productExists = wishlist.products.some(
            (item) => item.productId.toString() === productId
        );
        if (productExists) {
            return res.status(400).send('Product already in Wishlist');
        }
        wishlist.products.push({ productId });
        await wishlist.save();
        res.status(200).send('Product added to wishlist');

    } catch (error) {
        console.error('Error adding to wishlist:', error);
        res.status(500).send('Internal server error');
    }
};

const toggleWishlist = async (req, res) => {
    try {
        const { productId } = req.body;
        if (!productId) {
            return res.status(400).json({ success: false, message: 'Product ID is required' });
        }
        const sessionUser = req.session.user;
        if (!sessionUser) {
            return res.status(401).json({ success: false, message: 'Please login to manage your wishlist' });
        }
        const userId = sessionUser._id || sessionUser;

        let wishlist = await Wishlist.findOne({ userId });
        if (!wishlist) {
            wishlist = new Wishlist({ userId, products: [] });
        }

        const existingIndex = wishlist.products.findIndex(
            (item) => item.productId.toString() === productId
        );

        let added;
        if (existingIndex > -1) {
            wishlist.products.splice(existingIndex, 1);
            added = false;
        } else {
            const product = await Product.findById(productId).populate('category');
            const availability = checkProductAvailability(product);
            if (!availability.available) {
                return res.status(400).json({
                    success: false,
                    blocked: availability.blocked,
                    message: availability.message,
                });
            }
            wishlist.products.push({ productId });
            added = true;
        }

        await wishlist.save();
        return res.status(200).json({
            success: true,
            added,
            message: added ? 'Product added to wishlist' : 'Product removed from wishlist',
        });
    } catch (error) {
        console.error('Error toggling wishlist:', error);
        return res.status(500).json({ success: false, message: 'Internal server error' });
    }
};

const getWishlist = async (req, res) => {
    try {
        const sessionUser = req.session.user;

        if (!sessionUser) {
            return res.redirect('/login');
        }
        const userId = sessionUser._id || sessionUser;

        const wishlist = await Wishlist.findOne({ userId }).populate('products.productId');

        const wishlistProducts = wishlist && wishlist.products.length > 0
            ? wishlist.products
                .filter(item => item.productId)
                .map(item => ({
                    _id: item.productId._id,
                    name: item.productId.productName,
                    image: item.productId.productImage[0],
                    price: item.productId.salePrice,
                    description: item.productId.description,
                }))
            : [];

        res.render('wishlist', { wishlistProducts, user: sessionUser });
    } catch (error) {
        console.error('Error fetching wishlist:', error);
        res.status(500).send('Internal Server Error');
    }
};

const removeFromWishlist = async (req, res) => {
    try {
        const sessionUser = req.session.user;
        const productId = req.params.productId;

        if (!sessionUser) {
            return res.redirect('/login');
        }
        const userId = sessionUser._id || sessionUser;

        const wishlist = await Wishlist.findOne({ userId });
        if (!wishlist) {
            return res.status(404).send('wishlist not found');
        }

        wishlist.products = wishlist.products.filter(item => item.productId.toString() !== productId);
        await wishlist.save();
        res.redirect('/wishlist');
    } catch (error) {
        console.error('Error removing product from wishlist:', error);
        res.status(500).send('Failed to remove product');
    }
};

module.exports = {
    addToWishlist,
    toggleWishlist,
    getWishlist,
    removeFromWishlist,
};