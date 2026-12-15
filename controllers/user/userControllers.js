
const mongoose=require('mongoose');
const User=require('../../models/userSchema');
const Wallet=require('../../models/walletSchema');
const Category=require('../../models/categorySchema');
const Product=require('../../models/productSchema');
const Wishlist=require('../../models/wishlistSchema');
const env= require('dotenv').config();
const bcrypt= require('bcrypt');
const { sendVerificationEmail } = require('../../helpers/sendEmail');
const { checkProductAvailability } = require('../../helpers/availabilityCheck');

async function getWishlistProductIds(user) {
    if (!user) return [];
    const userId = user._id || user;
    const wishlist = await Wishlist.findOne({ userId }).select('products.productId').lean();
    return wishlist && wishlist.products
        ? wishlist.products.map(item => item.productId.toString())
        : [];
}


const pageNotFound= async(req,res)=>{
    try {
         res.render('page-404');
    } catch (error) {
        res.redirect('/pageNotFound')
        
    }
}


const loadHome = async (req, res) => {
    try {
        const user = req.session.user;
        const categories=await Category.find(({isListed:true}));
        let productData= await Product.find(
            {isBlocked:false,
                category:{$in:categories.map(category=>category._id)},
                quantity:{$gt:0}
            }
        ).populate('category', 'name').sort({ createdOn: -1 }).limit(4);

        const userData = user ? await User.findOne({ _id: user._id }) : null;
        res.render('home', { user: userData ,products:productData});
    } catch (error) {
        console.log('Home page not found', error);
        res.status(500).send('Server error');
    }
};

async function renderShopPage(req, res) {
    const sessionUser = req.session.user;
    const userData = sessionUser ? await User.findOne({ _id: sessionUser._id || sessionUser }) : null;
    const categories = await Category.find({ isListed: true });

    const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';
    const sortOption = typeof req.query.sort === 'string' ? req.query.sort.trim() : '';
    const searchQuery = typeof req.query.q === 'string' ? req.query.q.trim() : '';

    const rawMin = req.query.minPrice;
    const rawMax = req.query.maxPrice;
    const parsedMin = rawMin !== undefined && rawMin !== '' ? parseFloat(rawMin) : NaN;
    const parsedMax = rawMax !== undefined && rawMax !== '' ? parseFloat(rawMax) : NaN;

    const requestedPage = Math.max(1, parseInt(req.query.page, 10) || 1);
    const pageLimit = Math.min(48, Math.max(1, parseInt(req.query.limit, 10) || 9));

    const filter = { isBlocked: false };

    if (category) {
        const isValidListedCategory =
            mongoose.Types.ObjectId.isValid(category) &&
            categories.some(cat => cat._id.toString() === category);

        if (!isValidListedCategory) {
            return res.render('notfound', { user: userData });
        }
        filter.category = category;
    } else {
        filter.category = { $in: categories.map(cat => cat._id) };
    }

    if (!Number.isNaN(parsedMin) || !Number.isNaN(parsedMax)) {
        filter.salePrice = {};
        if (!Number.isNaN(parsedMin)) filter.salePrice.$gte = parsedMin;
        if (!Number.isNaN(parsedMax)) filter.salePrice.$lte = parsedMax;
    }

    if (searchQuery) {
        const escapedQuery = searchQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        filter.productName = { $regex: escapedQuery, $options: 'i' };
    }

    let sortQuery = { createdAt: -1 };
    switch (sortOption) {
        case 'priceLowHigh':
            sortQuery = { salePrice: 1, createdAt: -1 };
            break;
        case 'priceHighLow':
            sortQuery = { salePrice: -1, createdAt: -1 };
            break;
        case 'newArrivals':
            sortQuery = { createdAt: -1 };
            break;
        case 'aToZ':
            sortQuery = { productName: 1 };
            break;
        case 'zToA':
            sortQuery = { productName: -1 };
            break;
        default:
            sortQuery = { createdAt: -1 };
    }

    const totalProducts = await Product.countDocuments(filter);
    const totalPages = Math.max(1, Math.ceil(totalProducts / pageLimit));
    const currentPage = Math.min(requestedPage, totalPages);
    const skip = (currentPage - 1) * pageLimit;

    const products = await Product.find(filter)
        .populate('category', 'name')
        .collation({ locale: 'en', strength: 1 })
        .sort(sortQuery)
        .skip(skip)
        .limit(pageLimit);

    const wishlistProductIds = await getWishlistProductIds(userData);

    return res.render('shop', {
        user: userData,
        categories,
        products,
        selectedCategory: category,
        minPrice: !Number.isNaN(parsedMin) ? String(parsedMin) : '',
        maxPrice: !Number.isNaN(parsedMax) ? String(parsedMax) : '',
        searchQuery,
        sort: sortOption,
        currentPage,
        totalPages,
        totalProducts,
        wishlistProductIds,
    });
}

const loadShop = async (req, res) => {
    try {
        return await renderShopPage(req, res);
    } catch (error) {
        console.log('Shop page not found', error);
        res.status(500).send('Server error');
    }
};



const loadShopDetails = async (req, res) => {
    const user = req.session.user;
    const userData = user ? await User.findOne({ _id: user._id }) : null;
    try {
        const productId = req.params.productId;  

        const product = await Product.findOne({ _id: productId, isBlocked: false })
            .populate('category'); 

        if (!product || !product.category.isListed) {
            return res.render('notfound',{ user: userData})
        }

        const relatedProducts = await Product.find({
            category: product.category._id,
            _id: { $ne: productId }, 
            isBlocked: false
        }).limit(4);

        const categories = await Category.find({ isListed: true });

        const user = req.session.user ? await User.findOne({ _id: req.session.user._id || req.session.user }) : null;
        const wishlistProductIds = await getWishlistProductIds(user);

        res.render('shop-details', { user, categories, product, relatedProducts, wishlistProductIds });

    } catch (error) {
        console.error('Error loading product details', error);
        res.status(500).send('Server error');
    }
};


const shop = async (req, res) => {
    try {
        return await renderShopPage(req, res);
    } catch (error) {
        console.error("Error fetching products:", error);
        res.status(500).send("An error occurred while loading the shop.");
    }
};

const searchProducts = async (req, res) => {
    try {
        return await renderShopPage(req, res);
    } catch (error) {
        console.error("Error fetching products:", error);
        res.status(500).send("An error occurred while fetching products.");
    }
};



const loadSignup= async(req,res)=>{
    try {
        return res.render('signup');
    } catch (error) {
        console.log('Home page not found',error);
        res.status(500).send('Server error');
        
    }
}

const loadLogin= async(req,res)=>{
    try {
        if(!req.session.user){
            const message = ""; 
            res.render('login',{message});
        }else{
            res.redirect('/');
        }
        
    } catch (error) {
        res.redirect("pageNotFound")    
        
    }
}

const loadShopping= async(req,res)=>{
    try {
        return res.render('home');
    } catch (error) {
        console.log('Home page not found');
        res.status(500).send('Server error')
        
    }
}

function generateOtp(){
    return Math.floor(100000 + Math.random()*900000).toString()
}

const signup=async(req,res)=>{
    try {
        const {name,email,phone,password,cPassword,referralCode}=  req.body;
        const cleanName = (name || '').trim();
        const cleanEmail = (email || '').trim().toLowerCase();
        const cleanPhone = (phone || '').trim();

        if(!cleanName || !cleanEmail || !cleanPhone || !password){
            return res.render("signup",{message:'All required fields must be filled'})
        }

        if(password!==cPassword){
            return res.render("signup",{message:'Password do not match'})
        }

        const findUser=await User.findOne({email: cleanEmail});

        if(findUser){
            return res.render('signup',{message:'Email already exists'})
        }

        const otp= generateOtp();
        console.log("otp",otp)
        const emailSent=await sendVerificationEmail(cleanEmail,otp);

        if(!emailSent){
            return res.render('signup', { message: 'Email sending failed. Please verify email service configuration.' });
        }

        req.session.userOtp=otp;
        req.session.userData={email:cleanEmail,password,name:cleanName,phone:cleanPhone};

        req.session.save((err) => {
            if (err) {
                console.error('Session save error on signup:', err);
                return res.render('signup', { message: 'Unable to start verification session. Please try again.' });
            }
            console.log("OTP Sent",req.session.userOtp);
            return res.render("verify-otp",{referralCode: (referralCode || '').trim()});
        });

    } catch (error) {
        console.error('signup error',error);
        return res.render('signup',{message:'server error'})
    }
}

const securePassword = async (password) => {
    try {
        const passwordHash = await bcrypt.hash(password, 10);
        return passwordHash;
    } catch (error) {
        console.error("Error hashing password:", error);
        throw new Error('Password hashing failed');
    }
};
const generateReferralCode = () => {
    return Math.random().toString(36).substring(2, 8).toUpperCase(); 
};


const verifyOtp = async (req, res) => {
    try {
        const { otp, referralCode } = req.body;

        if (!req.session.userOtp || !req.session.userData) {
            return res.status(400).json({ success: false, message: "OTP session expired. Please sign up again." });
        }

        if (String(otp).trim() === String(req.session.userOtp)) {
            const user = req.session.userData;
            const cleanReferral = (referralCode || '').trim();
            let referrer = null;

            if (cleanReferral) {
                referrer = await User.findOne({ referralCode: cleanReferral });
                if (!referrer) {
                    return res.status(400).json({ success: false, message: "Invalid referral code" });
                }
            }

            const passwordHash = await securePassword(user.password);

            let newReferralCode = generateReferralCode();
            while (await User.findOne({ referralCode: newReferralCode })) {
                newReferralCode = generateReferralCode(); 
            }

            const userPayload = {
                name: user.name,
                email: user.email,
                phone: user.phone,
                password: passwordHash,
                referralCode: newReferralCode,
            };
            if (user.googleId) {
                userPayload.googleId = user.googleId;
            }

            const newUser = new User(userPayload);
            await newUser.save();

            if (referrer) {
                const referrerWallet = await Wallet.findOne({ userId: referrer._id });
                if (referrerWallet) {
                    referrerWallet.transaction.push({
                        amount: 100,
                        description: "Referral bonus",
                        type: "credit",
                    });
                    referrerWallet.totalAmount += 100;
                    await referrerWallet.save();
                } else {
                    await Wallet.create({
                        userId: referrer._id,
                        transaction: [
                            {
                                amount: 100,
                                description: "Referral bonus",
                                type: "credit",
                            },
                        ],
                        totalAmount: 100,
                    });
                }

                await Wallet.create({
                    userId: newUser._id,
                    transaction: [
                        {
                            amount: 100,
                            description: "Welcome bonus for referral",
                            type: "credit",
                        },
                    ],
                    totalAmount: 100,
                });
            }

            req.session.userOtp = null;
            req.session.userData = null;

            return res.json({ success: true, message: "OTP verified successfully", redirectUrl: '/login' });
        } else {
            return res.status(400).json({ success: false, message: "Invalid OTP, please try again" });
        }
    } catch (error) {
        console.error("Error verifying OTP:", error);
        return res.status(500).json({ success: false, message:'Server error during OTP verification' });
    }
};

const resendOtp= async(req,res)=>{
    try {
        const userData = req.session.userData;
        const email = userData && userData.email;

        if(!email){
            return res.status(400).json({success:false,message:'Session expired. Please sign up again.'})
        }
        const otp=generateOtp();
        req.session.userOtp=otp;
        
        const emailSent= await sendVerificationEmail(email,otp);
        if(emailSent){
            console.log('Resend OTP:',otp);
            req.session.save(() => {
                return res.status(200).json({success:true,message:"OTP Resend Successfully"});
            });
        }else{
            return res.status(500).json({success:false,message:"Failed to resend OTP, Please try again"})
        }

    } catch (error) {
        console.log("Error resending OTP",error);
        return res.status(500).json({success:false,message:"Internal server error"})
    }
}

const login=async(req,res)=>{
    try {
        
        const {email,password}=req.body;
        const cleanEmail = (email || '').trim().toLowerCase();
    
        const findUser= await User.findOne({isAdmin:0,email:cleanEmail});
        
        if(!findUser){
            return res.render('login',{message:"User not found  "})
        }
        
        if(findUser.isBlocked){
            return res.render('login',{message:"User is Blocked by admin"})
        }

        const passwordMatch = await bcrypt.compare(password,findUser.password);
        
        if(!passwordMatch){
            return res.render("login",{message:"Incorrect Password"});
        }

        req.session.user = {
            _id: findUser._id,
            name: findUser.name,
            email: findUser.email,
        };
        req.session.save((err) => {
            if (err) {
                console.error("Session save error", err);
            }
            res.redirect('/');
        });
    } catch (error) {
        console.error("Login error",error);
        res.render('login',{message:"login failed please try again later"});
    }
}

const logout=async (req,res)=>{
    try {
        req.session.destroy((err)=>{
            if(err){
                console.log("session destruction error",err.message);
                return res.redirect("/pageNotFound");
            }
            return res.redirect('/login')
        })
    } catch (error) {
        console.log("logout error",error);
        res.redirect("/pageNotFound");
    }
}

const checkProductStatus = async (req, res) => {
    try {
        const { productId } = req.params;
        if (!mongoose.Types.ObjectId.isValid(productId)) {
            return res.status(400).json({
                success: false,
                blocked: true,
                message: 'This product is no longer available.',
            });
        }
        const product = await Product.findById(productId).populate('category');
        const availability = checkProductAvailability(product);
        return res.json({
            success: availability.available,
            blocked: availability.blocked,
            message: availability.message,
        });
    } catch (error) {
        console.error('Error checking product status:', error);
        return res.status(500).json({
            success: false,
            blocked: false,
            message: 'Unable to verify product availability.',
        });
    }
};

module.exports={
    pageNotFound,
    loadHome,
    loadLogin,
    loadShopping,
    loadSignup,
    signup,
    verifyOtp,
    resendOtp,
    login,
    logout,
    loadShop,
    loadShopDetails,
    shop,
    searchProducts,
    checkProductStatus,
}