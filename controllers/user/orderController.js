const Order = require('../../models/orderSchema');
const Address = require('../../models/addressSchema');
const Product = require('../../models/productSchema');
const Cart = require('../../models/cartSchema');
const session = require('express-session');
const nodemailer = require('nodemailer');
const mongoose = require('mongoose');

const bcrypt = require('bcrypt');
const User = require('../../models/userSchema');
const Wallet = require('../../models/walletSchema');
const Coupon = require("../../models/couponSchema");
const env = require('dotenv').config();
const Razorpay = require('razorpay');
const crypto = require('crypto');
const PDFDocument = require('pdfkit');
const path = require('path'); 
const fs = require('fs'); 
const { log } = require('console');
const { checkCartAvailability, checkProductAvailability } = require('../../helpers/availabilityCheck');
const { validateAndCleanAppliedCoupon } = require('../../helpers/couponHelper');
const { formatISTDateTime } = require('../../helpers/dateFormatter');
const { creditWallet, cancelOrderItem } = require('../../helpers/orderHelper');



const addToOrder = async (req, res) => {
  try {
    const sessionUser = req.session.user;
    const userId = sessionUser && sessionUser._id ? sessionUser._id : sessionUser;
  
    const { selectedAddressId, paymentMethod, couponApplied,deliveryCharge } = req.body;
   
    let couponId = null;
    let couponAmount = null;
        if (couponApplied || (req.session && req.session.appliedCoupon)) {
            const couponCheck = await validateAndCleanAppliedCoupon(req, couponApplied, userId);
            if (!couponCheck.valid) {
                return res.status(400).json({
                    success: false,
                    couponRemoved: true,
                    message: couponCheck.message,
                    error: couponCheck.message,
                });
            }
            if (couponCheck.coupon) {
                couponId = couponCheck.coupon._id;
                couponAmount = Number(couponCheck.coupon.couponAmount || 0);
            }
        }
  

        const availability = await checkCartAvailability(userId);
        if (!availability.valid) {
            return res.status(400).json({
                success: false,
                blocked: availability.blocked,
                message: availability.message,
            });
        }
        const cart = availability.cart;

    const addressData = await Address.findOne(
      { userId, 'address._id': selectedAddressId },
      { 'address.$': 1 }
    );

    if (!addressData || addressData.address.length === 0) {
      return res.status(400).json({ message: 'Address not found.' });
    }
    const address = addressData.address[0];

    let paymentStatus;
    if (paymentMethod === 'Wallet' || paymentMethod === 'Razorpay') {
      paymentStatus = 'Success';
    } else if (paymentMethod === 'Cash on Delivery') {
      paymentStatus = 'Pending';
    } else {
      return res.status(400).json({ message: 'Invalid payment method.' });
    }

    let totalPrice = 0;
    let finalAmount=0;
    const orderedItems = [];

    for (const item of cart.items) {
      const { productId, quantity } = item;
      const price = productId.salePrice*quantity;
      const name = productId.productName;
      const images = productId.productImage;
      const itemTotalPrice = productId.regularPrice * quantity;
      let discountPrice = itemTotalPrice - price;

      totalPrice += price;
      finalAmount+=itemTotalPrice;
      if(itemTotalPrice)
      orderedItems.push({
        product: productId._id,
        quantity,
        price,
        totalPrice: itemTotalPrice,
        paymentMethod,
        paymentStatus,
        discountPrice,
        name,
        images,
        status: 'Pending',
      });


      if (productId.quantity < quantity) {
        return res.status(400).json({ message: `Insufficient stock for product: ${name}.` });
      }

      productId.quantity -= quantity;
      await productId.save();
    }

    const discount = finalAmount-totalPrice;
    if(couponAmount){
      totalPrice=totalPrice-couponAmount;
    }
    if(deliveryCharge>0){
      totalPrice+=deliveryCharge
    }
    

    if (paymentMethod === 'Wallet') {

      const wallet = await Wallet.findOne({ userId });

      if (!wallet || wallet.totalAmount < totalPrice) {
        return res.status(400).json({
          success: false,
          message: 'Insufficient balance in wallet. Please add funds or choose another payment method.',
        });
      }

      wallet.totalAmount -= totalPrice;
      wallet.transaction.push({
        amount: totalPrice,
        description: 'Order Payment',
        type: 'debit',
      });
      await wallet.save();
    }
  
    

    if(totalPrice>1000&&paymentMethod === 'Cash on Delivery'){
      return res.status(400).json({
        success: false,
        message: "Cash on Delivery is cont applicable. Please choose a different payment method.",
      });
    }
    const newOrder = new Order({
      Ordereditems: orderedItems,
      totalPrice,
      discount,
      finalAmount,
      address: selectedAddressId,
      paymentMethod,
      paymentStatus,
      invoiceDate: new Date(),
      status: 'Pending',
      couponApplied:couponId,
      userId,
      deliveryCharge,
    });
    
    await newOrder.save();
    
    await Cart.findOneAndUpdate({ userId }, { items: [] });

    if (req.session.appliedCoupon) {
      delete req.session.appliedCoupon;
    }
    res.status(201).json({
      success: true,
      message: 'Order placed successfully!',
      orderId: newOrder.orderId,
    });
  } catch (error) {
    console.error("Error in addToOrder:", error);
    res.status(500).json({ message: 'Failed to place order. Please try again later.' });
  }
};

const getOrders = async (req, res) => {
  try {
    const user = req.session.user;

    if (!user) {
      return res.redirect('/login');
    }

    const page = parseInt(req.query.page) || 1; 
    const limit = parseInt(req.query.limit) || 5; // Orders per page
    const skip = (page - 1) * limit;

    // Fetch total orders count
    const totalOrders = await Order.countDocuments({ userId: user });

    // Fetch paginated orders
    const orders = await Order.find({ userId: user })
      .populate('address')
      .populate({
        path: 'Ordereditems.product',
        select: 'name images'
      })
      .populate('couponApplied')
      .sort({ createdOn: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

    const totalPages = Math.ceil(totalOrders / limit);

    // Render the view with pagination data
    res.render('order', {
      orders,
      user,
      currentPage: page,
      totalPages,
    });
  } catch (error) {
    console.error("Error fetching orders:", error);
    res.status(500).send("Unable to fetch orders. Please try again later.");
  }
};



const cancelOrder = async (req, res) => {
  try {
    const { orderId, productId } = req.body;
    const result = await cancelOrderItem(orderId, productId);
    if (!result.ok) {
      return res.status(result.status).json({ success: false, message: result.message });
    }

    return res.json({ success: true, message: "Item status updated to 'Cancelled' successfully." });
  } catch (error) {
    console.error("Error canceling order item:", error);
    res.status(500).json({ success: false, message: "An error occurred while canceling the item." });
  }
};


const returnOrder = async (req, res) => {
  try {
    const { orderId, productId } = req.body;
 
    const order = await Order.findById(orderId);
 
    if (!order) {
      return res.status(404).json({ success: false, message: "Order not found." });
    }

    const itemIndex = order.Ordereditems.findIndex(item => item.product.toString() == productId);
    if (itemIndex === -1) {
      return res.status(404).json({ success: false, message: "Item not found in order." });
    }

    const orderedItem = order.Ordereditems[itemIndex];
    if (orderedItem.status === "Returned") {
      return res.status(400).json({ success: false, message: "Item is already returned." });
    }

    orderedItem.status = "Returned";
    const refundAmount = Number(orderedItem.price || orderedItem.totalPrice || 0);
    orderedItem.refundedAmount = refundAmount;
    await order.save();

    const product = await Product.findById(productId);
    if (!product) {
      return res.status(404).json({ success: false, message: "Product not found in database." });
    }
    product.quantity += orderedItem.quantity;
    await product.save();

    await creditWallet(order.userId, refundAmount, `Refund for return item: ${orderedItem.name}`);

    return res.json({ success: true, message: "Item status updated to 'Returned' successfully." });
  } catch (error) {
    console.error("Error canceling order item:", error);
    res.status(500).json({ success: false, message: "An error occurred while returning the item." });
  }
};

const instance = new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID,  
  key_secret: process.env.RAZORPAY_KEY_SECRET  
});


const razorpayCrate = async (req, res) => {
  const { amount, selectedAddressId, orderId, couponApplied } = req.body;

  try {
    if (selectedAddressId) {
      const sessionUser = req.session.user;
      if (!sessionUser) {
        return res.status(401).json({ success: false, message: 'Please login to continue.' });
      }
      const userId = sessionUser._id || sessionUser;
      const availability = await checkCartAvailability(userId);
      if (!availability.valid) {
        return res.status(400).json({
          success: false,
          blocked: availability.blocked,
          message: availability.message,
        });
      }
      if (couponApplied || (req.session && req.session.appliedCoupon)) {
        const couponCheck = await validateAndCleanAppliedCoupon(req, couponApplied, userId);
        if (!couponCheck.valid) {
          return res.status(400).json({
            success: false,
            couponRemoved: true,
            message: couponCheck.message,
          });
        }
      }
    } else if (orderId) {
      const existingOrder = await Order.findById(orderId).populate({
        path: 'Ordereditems.product',
        populate: { path: 'category' },
      });
      if (existingOrder && existingOrder.Ordereditems) {
        for (const item of existingOrder.Ordereditems) {
          const check = checkProductAvailability(item.product);
          if (!check.available) {
            return res.status(400).json({
              success: false,
              blocked: check.blocked,
              message: check.message,
            });
          }
        }
      }
    }

    const instance = new Razorpay({
      key_id: process.env.RAZORPAY_KEY_ID,  
      key_secret: process.env.RAZORPAY_KEY_SECRET  
    });
    const options = {
        amount: amount * 100, 
        currency: "INR",
        receipt: `order_rcptid_${Date.now()}`,
       
    };

      const order = await instance.orders.create(options); 
      res.json({ 
          success: true, 
          order_id: order.id, 
          amount: order.amount, 
          key_id: process.env.RAZORPAY_KEY_ID 
      });
  } catch (error) {
      console.error('Error creating Razorpay order:', error);
      res.status(500).json({ success: false, message: 'Failed to create Razorpay order.' });
  }
};


const verifyPayment =async(req,res)=> {

  const {razorpay_payment_id,razorpay_order_id,razorpay_signature}=req.body;

  const hmac = crypto.createHmac('sha256', process.env.RAZORPAY_KEY_SECRET);
 
  hmac.update(razorpay_order_id + '|' + razorpay_payment_id);
  const generatedSignature = hmac.digest('hex');
 if(generatedSignature === razorpay_signature){
  return res.status(200).json({success:true,message:"Success"});
 } 

};

const verifyPaymentAfterRetry = async (req, res) => {

  const { razorpay_payment_id, razorpay_order_id, razorpay_signature, orderId } = req.body;

 
  const hmac = crypto.createHmac('sha256', process.env.RAZORPAY_KEY_SECRET);
  hmac.update(razorpay_order_id + '|' + razorpay_payment_id);
  const generatedSignature = hmac.digest('hex');

  if (generatedSignature === razorpay_signature) {
    try {
      
      const order = await Order.findById(orderId);

      if (order && order.paymentStatus === 'Failed') {
       
        order.paymentStatus = 'Success'; 
        await order.save();
        
        return res.status(200).json({ success: true, message: 'Payment successfully verified.' });
      } else {
        return res.status(400).json({ success: false, message: 'Order payment status is not failed or order not found.' });
      }
    } catch (error) {
      console.error('Error verifying payment:', error);
      return res.status(500).json({ success: false, message: 'An error occurred while verifying payment.' });
    }
  } else {
    return res.status(400).json({ success: false, message: 'Payment verification failed: Invalid signature.' });
  }
};

const invoice = async (req, res) => {
  try {
    const { orderId, productId } = req.params;
    const userId = req.session.user;

    const user = await User.findById(userId);
    const userAddress = await Address.findOne({ userId }).exec();

    if (!userAddress || userAddress.address.length === 0) {
      return res.status(404).json({ message: 'Address not found' });
    }

    const order = await Order.findById(orderId)
      .populate('Ordereditems.product')
      .populate('address');

    if (!order) {
      return res.status(404).json({ message: 'Order not found' });
    }

    const item = order.Ordereditems.find(
      (item) => item.product._id.toString() === productId
    );
    if (!item) {
      return res.status(404).json({ message: 'Item not found in the order' });
    }

    const PDFDocument = require('pdfkit');
    const path = require('path');
    const fs = require('fs');

    const doc = new PDFDocument({ margin: 50 }); 
    const fileName = `invoice-${orderId}-${productId}.pdf`;
  

    res.setHeader('Content-Disposition', `attachment; filename=${fileName}`);
    res.setHeader('Content-Type', 'application/pdf');

    doc.pipe(res);

    // Header
    doc.fontSize(20).text('Regalia', { align: 'center' });
    doc.fontSize(10).text('Makeup Your Story!', { align: 'center' });
    doc.text('www.regalia.com | support@regalia.com', {
      align: 'center',
      underline: true,
    });
    doc.moveDown(1);

    // Invoice Title
    doc.fontSize(16).text('INVOICE', { align: 'center', underline: true }).moveDown(1);

    let orderDigits = String(order.orderId || '').replace(/\D/g, '');
    if (orderDigits.length < 6 && order._id) {
      orderDigits += String(order._id).replace(/\D/g, '');
    }
    const shortOrderDigits = orderDigits ? orderDigits.slice(-6).padStart(6, '0') : '000000';
    const address = userAddress.address[0];
    doc.fontSize(12).text('BILL TO:', 50, 150, { underline: true }).moveDown(0.5);
    doc.fontSize(10).text(`${user.name}`);
    doc.text(`${address.city}, ${address.state}, ${address.pincode}`);
    doc.text(`Phone: ${address.phone}`);
    doc.text(`Email: ${user.email}`);

    // Invoice Details
    doc.fontSize(12).text('INVOICE DETAILS:', 350, 150, { underline: true }).moveDown(0.5);
    doc.fontSize(10)
      .text(`Invoice No: #${shortOrderDigits}`, 350)
      .text(`Date: ${formatISTDateTime(order.createdOn || order.invoiceDate || new Date())}`, 350)
      .text(`Payment Method: ${order.paymentMethod || 'N/A'}`, 350);

    doc.moveDown(1.5);

    // Table Headers
    const tableTop = 250;
    doc.fontSize(10)
      .text('Product', 50, tableTop, { continued: true })
      .text('Quantity', 170, tableTop, { continued: true })
      .text('Price', 270, tableTop, { continued: true })
      .text('Total', 370, tableTop);

    doc.moveTo(50, tableTop + 15).lineTo(550, tableTop + 15).stroke();

    // Table Content Helper Function
    const addRow = (doc, y, col1, col2, col3, col4) => {
      doc.text(col1, 50, y, { continued: true })
        .text(col2, 200, y, { continued: true })
        .text(col3, 300, y, { continued: true })
        .text(col4, 400, y);
    };

    // Add Table Content
    let y = tableTop + 30;
    addRow(doc, y, item.product.productName, item.quantity.toString(), `$${item.price.toFixed(2)}`, `₹${item.totalPrice.toFixed(2)}`);

    doc.moveTo(50, y + 20).lineTo(550, y + 20).stroke();

    // Payment Summary
    const summaryTop = y + 40;
    doc.fontSize(10)
      .text(`Subtotal:`, 350, summaryTop, { continued: true })
      .text(`$${order.finalAmount.toFixed(2)}`, 450, summaryTop);
    doc.text(`Discount:`, 350, summaryTop + 15, { continued: true }).text(
      `-$${order.discount || '0.00'}`,
      445
    );
    doc.moveDown(1);
    doc.fontSize(12)
      .text(`Total Amount:`, 350, summaryTop + 25, { continued: true })
      .text(`$${order.totalPrice.toFixed(2)}`, 415);



    doc.end();
  } catch (error) {
    console.error('Error generating invoice:', error);
    res.status(500).json({ error: 'Failed to generate invoice' });
  }
};

const handlePaymentFailure = async (req, res) => {
  try {
    const sessionUser = req.session.user;
    const userId = sessionUser && sessionUser._id ? sessionUser._id : sessionUser;
    const { selectedAddressId, paymentMethod, couponApplied } = req.body;

    let couponId = null;
    let couponAmount = null;

    if (couponApplied || (req.session && req.session.appliedCoupon)) {
      const couponCheck = await validateAndCleanAppliedCoupon(req, couponApplied, userId);
      if (couponCheck.valid && couponCheck.coupon) {
        couponId = couponCheck.coupon._id;
        couponAmount = Number(couponCheck.coupon.couponAmount || 0);
      }
    }

    const cart = await Cart.findOne({ userId }).populate('items.productId');
    if (!cart || cart.items.length === 0) {
      return res.status(400).json({ message: 'Your cart is empty.' });
    }

    const addressData = await Address.findOne(
      { userId, 'address._id': selectedAddressId },
      { 'address.$': 1 }
    );
    if (!addressData || addressData.address.length === 0) {
      return res.status(400).json({ message: 'Address not found.' });
    }
    const address = addressData.address[0];

    let totalPrice = 0;
    let finalAmount = 0;
    const orderedItems = [];

    for (const item of cart.items) {
      const { productId, quantity } = item;

      const price = productId.salePrice * quantity;
      const name = productId.productName;
      const images = productId.productImage;
      const itemTotalPrice = productId.regularPrice * quantity;
      const discountPrice = itemTotalPrice - price;

      totalPrice += price;
      finalAmount += itemTotalPrice;

      orderedItems.push({
        product: productId._id,
        quantity,
        price,
        totalPrice: itemTotalPrice,
        discountPrice,
        name,
        images,
        status: 'Pending',
      });
    }

    const discount = finalAmount - totalPrice;

    if (couponAmount) {
      totalPrice -= couponAmount;
    }

    const newOrder = new Order({
      Ordereditems: orderedItems,
      totalPrice,
      discount,
      finalAmount,
      address: selectedAddressId,
      paymentMethod,
      paymentStatus: 'Failed', 
      invoiceDate: new Date(),
      status: 'Pending',
      couponApplied: couponId,
      userId,
    });

    await newOrder.save();

    await Cart.findOneAndUpdate({ userId }, { items: [] });

    res.status(201).json({
      success: true,
      message: 'Order saved with payment status "Failed".',
      orderId: newOrder.orderId,
    });
  } catch (error) {
    console.error('Error in handlePaymentFailure:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to save the order. Please try again later.',
    });
  }
};



module.exports = {
  addToOrder,
  getOrders,
  cancelOrder,
  returnOrder,
  razorpayCrate,
  verifyPayment,
  invoice,
  handlePaymentFailure,
  verifyPaymentAfterRetry,
};
