const express = require("express");
const router = express.Router();

const {
  spareFilterMiddleware,
} = require("../../controller/spareManagement/spareMiddleware");

const {
  orderTrackingAggregationFilters,
  orderTrackingDashboardProjection,
  getOKBudgetOrNGApprovedRequestSheets,
  findOrderTrackingData,
  addOrderTrackingExportFilters,
  collectOrderTrackingExportFilters,
  getOrderTrackingExportData,
  exportOrderTrackingResponse,
} = require("../../controller/spareManagement/sparePartOrderTrackingController");

router
  .route("/spareOrderTacking/spareRequestSheet")
  .get(
    spareFilterMiddleware,
    orderTrackingAggregationFilters,
    orderTrackingDashboardProjection,
    getOKBudgetOrNGApprovedRequestSheets,
    findOrderTrackingData,
  );

router
  .route("/spareOrderTacking/spareRequestSheet/export")
  .get(
    spareFilterMiddleware,
    orderTrackingAggregationFilters,
    addOrderTrackingExportFilters,
    collectOrderTrackingExportFilters,
    orderTrackingDashboardProjection,
    getOrderTrackingExportData,
    exportOrderTrackingResponse,
  );

module.exports = router;
