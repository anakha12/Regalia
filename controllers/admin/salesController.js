const Order = require("../../models/orderSchema");
const User = require("../../models/userSchema");
const Product = require("../../models/productSchema");
const Coupon = require("../../models/couponSchema");
const moment = require('moment');
const ExcelJS = require('exceljs');
const fs = require('fs');
const path = require('path');
const { formatISTDateTime } = require('../../helpers/dateFormatter');
const { getNetActiveOrderRevenue, getEffectiveOrderStatus } = require('../../helpers/orderHelper');


const getSales = async (req, res) => {
  try {
    const { filter, startDate, endDate } = req.query; 
    const validFilters = ['daily', 'weekly', 'monthly', 'yearly', 'custom'];
    const selectedFilter = validFilters.includes(filter) ? filter : 'daily';

    let start = new Date();
    let end = new Date();

    switch (selectedFilter) {
      case 'daily':
        start = new Date(start.setHours(0, 0, 0, 0));
        break;
      case 'weekly':
        start = new Date(start.setDate(start.getDate() - start.getDay()));
        break;
      case 'monthly':
        start = new Date(start.getFullYear(), start.getMonth(), 1);
        break;
      case 'yearly':
        start = new Date(start.getFullYear(), 0, 1);
        break;
      case 'custom':
        if (startDate && endDate) {
          start = new Date(startDate);
          end = new Date(endDate);
          end.setHours(23, 59, 59, 999);
        } else {
          return res.render('sales', { 
            error: 'Please provide both start and end dates for custom range.',
            filter: selectedFilter,
            totalOrders: 0,
            totalRevenue: 0,
            totalDiscount: 0,
            totalCouponAmount: 0,
            totalCustomers:0,
            deliveryCharge:0,
            revenueAfterDiscount: 0,
            totalDiscountOffer:0,
            statusCounts: {},
            paymentMethods: {},
            orders: [],
            moment,
          });
        }
        break;
    }

    const orders = await Order.find({
      createdOn: { $gte: start, $lte: end },
      paymentStatus: 'Success',
    })
      .populate('userId')
      .populate('Ordereditems.product')
      .populate('couponApplied');

    let totalRevenue = 0;
    let totalDiscount = 0;
    let totalCouponAmount = 0;
    const statusCounts = {};
    const uniqueUsers = new Set();
    let final = 0;
    let deliveryCharge = 0;

    orders.forEach(order => {
      if (order.userId?._id) {
        uniqueUsers.add(order.userId._id.toString());
      }

      (order.Ordereditems || []).forEach(item => {
        statusCounts[item.status] = (statusCounts[item.status] || 0) + 1;
      });

      const activeItems = (order.Ordereditems || []).filter(
        item => item.status !== 'Cancelled' && item.status !== 'Returned'
      );
      if (order.status === 'Cancelled' || activeItems.length === 0) {
        return;
      }

      const netOrderAmount = getNetActiveOrderRevenue(order);
      if (netOrderAmount <= 0) {
        return;
      }

      final += netOrderAmount;
      deliveryCharge += Number(order.deliveryCharge || 0);

      activeItems.forEach(item => {
        totalRevenue += Number(item.totalPrice || 0);
      });

      const hasInactiveItems = activeItems.length !== (order.Ordereditems || []).length;
      if (hasInactiveItems) {
        totalDiscount += activeItems.reduce(
          (sum, item) => sum + Number(item.discountPrice || 0),
          0
        );
      } else {
        totalDiscount += Number(order.discount || 0);
      }

      if (order.couponApplied) {
        totalCouponAmount += parseFloat(order.couponApplied.couponAmount) || 0;
      }
    });

    const totalOrders = orders.length;
    const totalCustomers = await User.countDocuments();

    const paymentMethods = orders.reduce((counts, order) => {
      counts[order.paymentMethod] = (counts[order.paymentMethod] || 0) + 1;
      return counts;
    }, {});
    let totalDiscountOffer = totalDiscount + totalCouponAmount;
    return res.render('sales', {
      error: null,
      filter: selectedFilter,
      startDate,
      endDate,
      totalOrders,
      totalCustomers: uniqueUsers.size,
      totalRevenue,
      totalDiscount,
      totalCouponAmount,
      totalDiscountOffer,
      deliveryCharge,
      revenueAfterDiscount: final,
      statusCounts,
      paymentMethods,
      orders: orders.map(order => {
        const plain = typeof order.toObject === 'function' ? order.toObject() : order;
        plain.effectiveStatus = getEffectiveOrderStatus(plain);
        return plain;
      }),
      moment,
    });
  } catch (error) {
    console.error('Error in getSales controller:', error);
    res.status(500).send('Internal Server Error');
  }
};


const calculateDateRange = (filter, startDate, endDate) => {
  let start = new Date();
  let end = new Date();

  switch (filter) {
    case 'daily':
      start.setHours(0, 0, 0, 0);
      end.setHours(23, 59, 59, 999);
      break;
    case 'weekly':
      start.setDate(start.getDate() - start.getDay());
      start.setHours(0, 0, 0, 0);
      end = new Date(start);
      end.setDate(start.getDate() + 6);
      end.setHours(23, 59, 59, 999);
      break;
    case 'monthly':
      start = new Date(start.getFullYear(), start.getMonth(), 1);
      end = new Date(start.getFullYear(), start.getMonth() + 1, 0);
      end.setHours(23, 59, 59, 999);
      break;
    case 'yearly':
      start = new Date(start.getFullYear(), 0, 1);
      end = new Date(start.getFullYear(), 11, 31);
      end.setHours(23, 59, 59, 999);
      break;
    case 'custom':
      if (startDate && endDate) {
        start = new Date(startDate);
        end = new Date(endDate);
        end.setHours(23, 59, 59, 999);
      } else {
        throw new Error('Invalid date range for custom filter');
      }
      break;
    default:
      throw new Error('Invalid filter type');
  }

  return { start, end };
};



const downloadSalesExcel = async (req, res) => {
  try {
    const { filter, startDate, endDate } = req.query;

    const { start, end } = calculateDateRange(filter, startDate, endDate);

    const orders = await Order.find({
      createdOn: { $gte: start, $lte: end },
      paymentStatus: 'Success',
    })
      .populate('userId')
      .populate('Ordereditems.product');

    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet('Sales Report');

    worksheet.columns = [
      { header: 'Order ID', key: 'orderId', width: 20 },
      { header: 'Date (IST)', key: 'date', width: 28 },
      { header: 'Customer Name', key: 'customer', width: 25 },
      { header: 'Payment Method', key: 'paymentMethod', width: 20 },
      { header: 'Status', key: 'status', width: 15 },
      { header: 'Order Amount', key: 'totalPrice', width: 15 },
      { header: 'Net Revenue', key: 'netRevenue', width: 15 },
    ];

    orders.forEach(order => {
      const netRevenue = getNetActiveOrderRevenue(order);
      const effectiveStatus = getEffectiveOrderStatus(order);

      worksheet.addRow({
        orderId: order.orderId || 'N/A',
        date: formatISTDateTime(order.createdOn || order.invoiceDate),
        customer: order.userId?.name || 'N/A',
        paymentMethod: order.paymentMethod || 'N/A',
        status: effectiveStatus,
        totalPrice: Number(order.totalPrice || 0).toFixed(2),
        netRevenue: netRevenue.toFixed(2),
      });
    });

    const filePath = path.join(__dirname, '../../public/sales-report.xlsx');
    await workbook.xlsx.writeFile(filePath);

    res.download(filePath, 'sales-report.xlsx', err => {
      if (err) {
        console.error('Error downloading the Excel file:', err);
        return res.status(500).send('Could not download the file');
      }
      fs.unlinkSync(filePath); 
    });
  } catch (error) {
    console.error('Error generating Excel file:', error);
    res.status(500).send('Internal Server Error');
  }
};

module.exports = {
  getSales,
  downloadSalesExcel
};
