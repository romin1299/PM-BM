import React, { memo, useMemo, useCallback, useState, useRef } from "react";
import { useNavigate } from "react-router-dom";

import CircleIcon from "@mui/icons-material/Circle";
import RemoveRedEyeIcon from "@mui/icons-material/RemoveRedEye";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import DescriptionIcon from "@mui/icons-material/Description";
import EditIcon from "@mui/icons-material/Edit";
import AppRegistrationIcon from "@mui/icons-material/AppRegistration";

import WithFilters from "../../Component/Common/WithFilters";
import SpareSheetCustomTable, {
  UptoMachineHeaders,
  PartDetailsHeaders,
} from "../../Component/SpareSheetCustomTable";
import OtherTaskStatusConfiguration from "./OtherTaskStatusConfiguration";
import OtherFilters from "./OtherFilters";
import SpareSummery from "../SpareSheets/SpareSummery";
import ExportCSV from "../SparePartIssuance/ExportCSV";

import "./SpareOrderTracking.scss";

const taskStatusMappingKeys1 = [
  {
    key: "rsSubmitted",
    popupTitle: "",
  },
  {
    key: "rsHODApproval",
    popupTitle: "",
  },
  {
    key: "rsToolroomApproval",
    popupTitle: "",
  },
];

const taskStatusMappingKeys2 = [
  {
    key: "rsPRGeneration",
    popupTitle: "PR Generation",
  },
  {
    key: "rsPRAssignToAllBuyers",
    popupTitle: "PR Approval",
  },
  {
    key: "rsPOIssueToVendor",
    popupTitle: "PO Made",
  },
  {
    key: "rsPartReceive",
    popupTitle: "Part Receipt",
  },
  {
    key: "rsPartInspection",
    popupTitle: "Part Inspection",
  },
  {
    key: "rsMRNIssued",
    popupTitle: "MRN Issued",
  },
  {
    key: "rsMRNApproved",
    popupTitle: "MRN Approved",
  },
];

/**
 * A "For use" part is consumed on the machine rather than stocked, so it skips
 * inspection: receipt goes straight to MRN. The server sends no status for the
 * stage; the cell says so instead of sitting blank.
 */
const isStageSkipped = (otherData, key) =>
  key === "rsPartInspection" && otherData?.newPartFor === "For use";

const colorsBasedOnTaskStatus = {
  assigned: "white",
  runningLate: "red",
  achieved: "green",
  delayedApproval: "yellow",
};

const TDWrapper = ({ children }) => (
  <td className="td-padding ">
    <div className="d-flex align-items-center justify-content-center">
      {children}
    </div>
  </td>
);

const ViewTD = memo(({ _id, navigate }) => (
  <TDWrapper>
    <RemoveRedEyeIcon
      fontSize="small"
      className="button-style text-primary"
      onClick={() =>
        navigate(`/spare/spareNewPartRequest/?_id=${_id}&action=view`)
      }
    />
  </TDWrapper>
));

const PRLinkTD = memo(() => (
  <TDWrapper>
    <OpenInNewIcon fontSize="small" className="button-style text-primary" />
  </TDWrapper>
));

const EditTD = memo(({ _id, navigate }) => (
  <TDWrapper>
    <DescriptionIcon
      fontSize="small"
      className="button-style text-primary"
      onClick={() => navigate(`/spare/spareNewPartRequest/?_id=${_id}`)}
    />
  </TDWrapper>
));

const MasterTD = memo(
  ({
    canConfigureMaster,
    isToolRoomApproved,
    _id,
    partId,
    masterId,
    navigate,
  }) => {
    const handleClick = useCallback(() => {
      const queryParams = masterId
        ? `masterId=${masterId}`
        : `sheetId=${_id}&partId=${partId}`;
      return navigate(`/spare/spareMasterRegistration/?${queryParams}`);
    }, [navigate, _id, partId, masterId]);

    if (!canConfigureMaster) return <TDWrapper></TDWrapper>;
    else if (!isToolRoomApproved)
      return (
        <TDWrapper>
          <AppRegistrationIcon fontSize="small" className="text-muted" />
        </TDWrapper>
      );
    return (
      <TDWrapper>
        <AppRegistrationIcon
          fontSize="small"
          className="button-style text-primary"
          onClick={handleClick}
        />
      </TDWrapper>
    );
  },
);

const EditOtherTrackingFields = memo(
  ({ popupRef, otherData, updateRow, handleModal }) => (
    <div className="d-flex align-items-center justify-content-center flex-column">
      <EditIcon
        fontSize="small"
        className="button-style text-primary"
        onClick={() => {
          handleModal({
            popupRef,
            updateRow,
            axiosParams: {
              _id: otherData?._id,
              cellId: otherData?.cell?._id,
              batchId: otherData?.changeParts?.batchId,
              masterId: otherData?.changeParts?.masterId,
              partId: otherData?.changeParts?._id,
              maker: otherData?.changeParts?.maker,
              requestedField: popupRef?.key,
            },
          });
        }}
      />
    </div>
  ),
);

/**
 * The PO number beside PO Made. Unlike the lead-time stages it is not gated to
 * Tool Room or to Edit mode: any user may open the popup to add or edit it. It
 * shows once the part is in the ordering flow (canTrack), matching the other
 * ordering columns, which are blank until then.
 */
const PONumberTD = memo(({ otherData, handleModal, updateRow, canTrack }) => {
  if (!canTrack) return <td className="td-padding " />;

  return (
    <td className="td-padding ">
      <div className="d-flex align-items-center justify-content-center flex-column gap-1">
        {otherData?.changeParts?.poNumber && (
          <small>{otherData?.changeParts?.poNumber}</small>
        )}
        <EditIcon
          fontSize="small"
          className="button-style text-primary"
          onClick={() =>
            handleModal({
              popupRef: {
                key: "poNumber",
                popupTitle: "PO Number",
                variant: "poNumber",
              },
              updateRow,
              axiosParams: {
                _id: otherData?._id,
                partId: otherData?.changeParts?._id,
              },
            })
          }
        />
      </div>
    </td>
  );
});

const SelectTD = memo(
  ({ setObj, isSelected, handleToggleSelect, canTrack, batchId }) =>
    !canTrack || batchId ? (
      <TDWrapper></TDWrapper>
    ) : (
      <TDWrapper>
        <input
          type="checkbox"
          checked={isSelected}
          onChange={() => handleToggleSelect(setObj?.partId, setObj)}
        />
      </TDWrapper>
    ),
);

const TaskStatusTd = memo(
  ({
    mappingArray = [],
    otherData,
    mode,
    handleModal,
    updateRow,
    canTrack,
    isEditableRow = false,
    isViewOnly = true,
  }) =>
    mappingArray?.map((item) => {
      const statusTd = (
        <td className="td-padding " key={item?.key}>
          {isStageSkipped(otherData, item?.key) && (
            <div className="d-flex justify-content-center">
              <small
                className="text-muted"
                title="Not required for a part for use"
              >
                N/A
              </small>
            </div>
          )}
          {otherData?.[item?.key]?.taskStatus && (
            <div className="d-flex align-items-center justify-content-center flex-column">
              <CircleIcon
                fontSize="small"
                sx={{
                  display: "inline-flex",
                  border:
                    colorsBasedOnTaskStatus?.[
                      otherData?.[item?.key]?.taskStatus
                    ] === "white"
                      ? "1px solid grey"
                      : "none",
                  borderRadius: "50%",
                  color:
                    colorsBasedOnTaskStatus?.[
                      otherData?.[item?.key]?.taskStatus
                    ],
                }}
              />
              {otherData?.[item?.key]?.timeStamp}
              {mode === "Edit" &&
                otherData?.requestSheetStatus === "Completed" &&
                !isViewOnly &&
                canTrack &&
                (otherData?.rsPRGeneration?.taskStatus || isEditableRow) && (
                  <EditOtherTrackingFields
                    handleModal={handleModal}
                    otherData={otherData}
                    updateRow={updateRow}
                    popupRef={item}
                  />
                )}
            </div>
          )}
        </td>
      );

      // The free-text PO Number sits immediately after PO Made and, unlike the
      // stages, is open to every user — so it is drawn here regardless of mode.
      if (item?.key !== "rsPOIssueToVendor") return statusTd;

      return (
        <React.Fragment key={item?.key}>
          {statusTd}
          <PONumberTD
            otherData={otherData}
            handleModal={handleModal}
            updateRow={updateRow}
            canTrack={canTrack}
          />
        </React.Fragment>
      );
    }),
);

const TaskStatusMappingComponent = memo(
  ({
    otherData,
    navigate,
    removeRow,
    selectedRows,
    handleToggleSelect,
    showOnlySelected,
    isEditableRow = false,
    ...rest
  }) => (
    <>
      <TDWrapper>{otherData?.newOrReOrderRequest}</TDWrapper>
      <UptoMachineHeaders otherData={otherData} />
      <PartDetailsHeaders otherData={otherData} />
      <ViewTD _id={otherData?._id} navigate={navigate} />
      <PRLinkTD />
      <EditTD _id={otherData?._id} navigate={navigate} />
      <TaskStatusTd
        mappingArray={taskStatusMappingKeys1}
        otherData={otherData}
        isViewOnly={true}
        {...rest}
      />
      <MasterTD
        _id={otherData?._id}
        isToolRoomApproved={otherData?.rsToolroomApproval?.timeStamp}
        canConfigureMaster={otherData?.canConfigureMaster}
        partId={otherData?.changeParts?._id}
        masterId={otherData?.changeParts?.masterId}
        navigate={navigate}
      />
      {!showOnlySelected && (
        <SelectTD
          setObj={{
            partId: otherData?.changeParts?._id,
            cellId: otherData?.cell?._id,
            maker: otherData?.changeParts?.maker,
          }}
          batchId={otherData?.changeParts?.batchId}
          isSelected={selectedRows.has(otherData?.changeParts?._id)}
          handleToggleSelect={handleToggleSelect}
          canTrack={otherData?.canTrack}
        />
      )}

      <TaskStatusTd
        canTrack={otherData?.canTrack}
        mappingArray={taskStatusMappingKeys2}
        otherData={otherData}
        isEditableRow={isEditableRow}
        isViewOnly={false}
        {...rest}
      />
    </>
  ),
);

const OrderTrackingDashboard = memo((props) => {
  const navigate = useNavigate();

  const [modelState, setModelState] = useState({
    show: false,
    popupRef: {
      key: "rsPRAssignToAllBuyers",
      popupTitle: "PR Assign",
    },
    axiosParams: {},
    updateRow: () => {},
  });

  const [otherSelectedFilters, setOtherSelectedFilters] = useState({
    pendingStage: "All",
    partRequestFor: "All",
    search: "",
  });

  const [mode, setMode] = useState("View");

  const [showOnlySelected, setShowOnlySelected] = useState(false);
  const [selectedRows, setSelectedRows] = useState(() => new Map());

  const handleToggleSelect = useCallback((_id, setObj = {}) => {
    setSelectedRows((prev) => {
      const next = new Map(prev);
      if (next.has(_id)) {
        next.delete(_id);
      } else {
        next.set(_id, setObj);
      }
      return next;
    });
  }, []);

  /**
   * A part that has been batched loses its checkbox, so if it stayed selected
   * the selection could neither be seen nor undone — and the next PR Generation
   * would send that finished part again and re-batch it. Batched parts are
   * therefore dropped from the selection. On the L2 sheet the drop waits until
   * the reader goes back to L1: rows there are shown *because* they are
   * selected, and the batch must stay in view for its remaining stages. Ticks on
   * parts that were not batched survive the round trip, so the reader can go
   * back to L1 to add rows and return.
   */
  const batchedWhileOnL2Ref = useRef(new Set());

  const dropFromSelection = useCallback((partIds) => {
    setSelectedRows((prev) => {
      if (!partIds.some((id) => prev.has(id))) return prev;
      const next = new Map(prev);
      partIds.forEach((id) => next.delete(id));
      return next;
    });
  }, []);

  const handleRowsUpdated = useCallback(
    (spareParts = []) => {
      modelState.updateRow(spareParts);

      const batched = spareParts
        .filter((row) => row?.changeParts?.batchId)
        .map((row) => row.changeParts._id);
      if (!batched.length) return;

      if (showOnlySelected)
        batched.forEach((id) => batchedWhileOnL2Ref.current.add(id));
      else dropFromSelection(batched);
    },
    [modelState.updateRow, showOnlySelected, dropFromSelection],
  );

  const handleToggleL2Sheet = useCallback(() => {
    setShowOnlySelected((prev) => {
      if (prev) {
        setMode("View");
        dropFromSelection([...batchedWhileOnL2Ref.current]);
        batchedWhileOnL2Ref.current = new Set();
      }
      return !prev;
    });
  }, [dropFromSelection]);

  const handleSelectOtherFilters = useCallback(
    (next) =>
      setOtherSelectedFilters((prev) => ({
        ...prev,
        ...next,
      })),
    [],
  );

  const handleModal = useCallback(
    (propState) =>
      setModelState((prev) => ({
        show: !prev?.show,
        ...propState,
      })),
    [],
  );

  const otherParentProps = useMemo(
    () => ({
      navigate,
      handleModal,
      mode,
      selectedRows,
      handleToggleSelect,
      showOnlySelected,
      isEditableRow: selectedRows.size > 0 && showOnlySelected,
    }),
    [
      navigate,
      handleModal,
      mode,
      selectedRows,
      handleToggleSelect,
      showOnlySelected,
    ],
  );

  const apiReferencePropsBasedOnFilters = useMemo(
    () => ({
      params: {
        flagForTogglingFilter: props?.flagForTogglingFilter,
        selectedValue: props?.selectedValue,
        selectedYear: props?.selectedYear,
        ...otherSelectedFilters,
      },
      referenceArrayForUseEffect: [
        props?.flagForTogglingFilter,
        props?.selectedValue,
        props?.selectedYear,
        otherSelectedFilters?.pendingStage,
        otherSelectedFilters?.partRequestFor,
        otherSelectedFilters?.search,
      ],
    }),
    [
      otherSelectedFilters,
      props?.flagForTogglingFilter,
      props?.selectedValue,
      props?.selectedYear,
    ],
  );

  const tableHeaders = useMemo(
    () => [
      "Order Type",
      "Request No",
      "Product",
      "Maker",
      "Line",
      "Machine No",
      // "Machine Name",
      "Part name",
      "Part model",
      "View",
      "PR Link",
      "Edit",
      "Request Submitted",
      "Internal Approval",
      "Tool Room Approval",
      "Master",
      ...(showOnlySelected ? [] : ["Select to Continue"]),
      "PR Generation",
      "PR Approval",
      "PO Made",
      "PO Number",
      "Part Receipt",
      "Part Inspection",
      "MRN Issued",
      "MRN Approved",
    ],
    [showOnlySelected],
  );

  /**
   * The CSV must follow whatever the reader is looking at. On L2 that is the
   * ticked part rows, so their ids travel with the request; otherwise the
   * server exports every row that survives the hierarchy, department, stage
   * and search filters.
   */
  const exportParams = useMemo(
    () => ({
      ...apiReferencePropsBasedOnFilters.params,
      ...(showOnlySelected
        ? {
            showOnlySelected: "true",
            selectedPartIds: [...selectedRows.keys()].join(","),
          }
        : {}),
    }),
    [
      apiReferencePropsBasedOnFilters.params,
      showOnlySelected,
      selectedRows,
    ],
  );

  return (
    <div style={{ overflow: "auto" }}>
      <div className="cell p-2 rounded-2 d-flex justify-content-between">
        <SpareSummery
          apiReferencePropsBasedOnFilters={apiReferencePropsBasedOnFilters}
        />
        <div className="d-flex gap-2 justify-content-end">
          <OtherFilters
            {...otherSelectedFilters}
            mode={mode}
            setMode={setMode}
            handleSelectOtherFilters={handleSelectOtherFilters}
          />
          <ExportCSV
            axiosParams={exportParams}
            url="/v1/spare/spareOrderTacking/spareRequestSheet/export"
          />
        </div>
      </div>
      <SpareSheetCustomTable
        apiReferencePropsBasedOnFilters={apiReferencePropsBasedOnFilters}
        url="/v1/spare/spareOrderTacking/spareRequestSheet"
        tableHeaders={tableHeaders}
        OtherComp={TaskStatusMappingComponent}
        otherParentProps={otherParentProps}
        showOnlySelected={showOnlySelected}
        selectedRows={selectedRows}
      />

      {modelState?.show && (
        <OtherTaskStatusConfiguration
          {...modelState}
          updateRow={handleRowsUpdated}
          selectedRows={selectedRows}
          handleModal={handleModal}
        />
      )}

      <div className="p-2 rounded-2 d-flex gap-2">
        <button
          disabled={selectedRows.size === 0}
          className="btn bg-success"
          onClick={handleToggleL2Sheet}
        >
          {showOnlySelected
            ? "Back to L1 sheet"
            : `Generate Batch wise L2 sheet`}
        </button>
      </div>
    </div>
  );
});

const SpareOrderingDashboard = () => (
  <WithFilters
    title="Ordered Spare Part Tracking"
    PropComp={OrderTrackingDashboard}
  />
);

export default SpareOrderingDashboard;
