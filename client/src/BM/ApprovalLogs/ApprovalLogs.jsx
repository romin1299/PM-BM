import React, { useEffect, useRef, useState, useReducer } from "react";
import { Table, Input, ConfigProvider } from "antd";
import moment from "moment-timezone";
import ChartsToolbar from "../Reports/ManHourReport/SubComponents/ChartsToolbar";
import {
  initialState,
  reducer,
} from "../Reports/ManHourReport/SubComponents/CommonFiltrationComponent";
import { Container } from "react-bootstrap";
import BMTitlebar from "../Component/BMTitlebar";
import { Row, Col } from "react-bootstrap";
const Search = Input.Search;

const ApprovalLogs = () => {
  const [approvalLogs, setApprovalLogs] = useState([]);
  // const [approverHeaderList, setApproverHeaderList] = useState([]);

  const [columns, setColumns] = useState([]);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [searchText, setSearchText] = useState("");
  const [sorterState, setSorterState] = useState({
    field: "machineNo",
    order: "descend",
  });
  const requestIdRef = useRef(0);

  let commonColumns = [
    {
      title: "Cell",
      dataIndex: "cell",
      // filters: [
      //   {
      //     text: "MA2",
      //     value: "MA2",
      //   },
      //   {
      //     text: "MA3",
      //     value: "MA3",
      //   },
      // ],
      // specify the condition of filtering result
      // here is that finding the name started with `value`
      // onFilter: (value, record) => record.line.indexOf(value) === 0,
      sorter: true,
      // fixed: "left",
      width: "15%",
      // sortDirections: ["descend"],
    },
    {
      title: "Line",
      dataIndex: "line",
      // filters: [
      //   {
      //     text: "MA2",
      //     value: "MA2",
      //   },
      //   {
      //     text: "MA3",
      //     value: "MA3",
      //   },
      // ],
      // specify the condition of filtering result
      // here is that finding the name started with `value`
      // onFilter: (value, record) => record.line.indexOf(value) === 0,
      sorter: true,
      // fixed: "left",
      width: "15%",
      // sortDirections: ["descend"],
    },
    {
      title: "Machine No.",
      dataIndex: "machineNo",
      defaultSortOrder: "descend",
      sorter: true,
      // fixed: "left",
      width: "15%",
    },
    {
      title: "Machine Name",
      dataIndex: "machineName",
      // fixed: "left",
      width: "15%",
    },
    {
      title: "Request-Sheet No.",
      dataIndex: "requestSheetNoOfBM",
      sorter: true,
      // fixed: "left",
      width: "20%",
    },
    {
      title: "Problem Ocurred",
      dataIndex: "problemOccurredDateAndTimeOfBMForTable",
      sorter: true,
      // fixed: "left",
      width: "15%",
    },
    {
      title: "Assign User",
      dataIndex: "assignUser",
      // fixed: "left",
      width: "15%",
      render: (text, record) => {
        return `${record?.assignUser}, ${
          record?.handOverUser ? record?.handOverUser : ""
        }`;
      },
    },
    // {
    //   title: "MTD TL",
    //   render: (text, record) =>
    //     record.approvalStatusOfMTD_TL?.map((value, idx) => (
    //       <>
    //         <span>
    //           <b> {value}</b> - {record?.approverNameLogOfMTD_TL?.[idx]} ,{" "}
    //           {moment(record.approvalDateAndTimeOfMTD_TL?.[idx])
    //             .tz("Asia/Kolkata")
    //             .format("DD-MM-YYYY THH:mm")}
    //         </span>
    //         <br />
    //       </>
    //     )),
    // },
    // {
    //   title: "MTD HOSS",
    //   render: (text, record) =>
    //     record[`approvalStatusOf${(MTD_HOSS).replace(" ", "_")}`]?.map((value, idx) => (
    //       <>
    //         <span>
    //           <b> {value} </b> - {record?.approverNameLogOfMTD_HOSS?.[idx]} ,{" "}
    //           {moment(record.approvalDateAndTimeOfMTD_HOSS?.[idx])
    //             .tz("Asia/Kolkata")
    //             .format("DD-MM-YYYY THH:mm")}
    //         </span>
    //         <br />
    //       </>
    //     )),
    // },
  ];

  const generateHeader = async (approverHeaderList) => {
    let mergedApprovalListArrayForTable = [];
    approverHeaderList?.map((valueOfApprover) => {
      mergedApprovalListArrayForTable.push({
        title: `${valueOfApprover}`,
        render: (text, record) =>
          record[`approvalStatusOf${valueOfApprover.replace(" ", "_")}`]?.map(
            (value, idx) => (
              <>
                <span>
                  <b> {value}</b> -{" "}
                  {
                    record[
                      `approverNameLogOf${valueOfApprover.replace(" ", "_")}`
                    ]?.[idx]
                  }{" "}
                  ,{" "}
                  {record[
                    `approvalDateAndTimeOf${valueOfApprover.replace(" ", "_")}`
                  ]?.[idx] &&
                    moment(
                      record[
                        `approvalDateAndTimeOf${valueOfApprover.replace(
                          " ",
                          "_"
                        )}`
                      ]?.[idx]
                    )
                      .tz("Asia/Kolkata")
                      .format("DD-MM-YYYY THH:mm")}
                  {value === "Rejected" && (
                    <>
                      {", "}
                      <b>Remarks:</b>{" "}
                      {record?.rejectedRemarksOfRequestSheet?.[idx]}
                    </>
                  )}
                </span>
                <br />
              </>
            )
          ),

        width: 300,
      });
    });

    setColumns(commonColumns.concat(mergedApprovalListArrayForTable));
  };

  const [reduceState, reducerDispatch] = useReducer(reducer, initialState());
  const baseUrlForFiltering = "/getFiltrationValue/all-filtration";

  const getApprovalLogDetails = async ({
    nextPage = page,
    nextPageSize = pageSize,
    nextSearch = searchText,
    nextOrderBy = sorterState.field,
    nextOrderDirection = sorterState.order,
  } = {}) => {
    if (!reduceState?.selectedValue) {
      setLoading(false);
      return;
    }

    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    setLoading(true);

    try {
      const params = new URLSearchParams({
        selectedYear: reduceState?.selectedYear ?? "",
        selectedMonth: reduceState?.selectedMonth ?? "",
        page: String(nextPage),
        pageSize: String(nextPageSize),
      });

      if (nextSearch) params.set("search", nextSearch);
      if (nextOrderBy) {
        params.set("orderBy", nextOrderBy);
        params.set(
          "orderDirection",
          nextOrderDirection === "ascend" ? "asc" : "desc",
        );
      }

      const res = await fetch(
        `/getApprovalLogDetails/${reduceState?.flagForTogglingFilter}/${reduceState?.selectedValue}/?${params.toString()}`,
        {
          method: "GET",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
          },
          credentials: "include",
        },
      );

      const data = await res.json();
      if (requestId !== requestIdRef.current) return;

      if (res.status === 404) {
        console.log("error", data?.message);
        setApprovalLogs([]);
        setTotal(0);
      } else {
        generateHeader(data?.mergedApprovalListArray ?? []);
        setApprovalLogs(data?.approvalDataLogs ?? []);
        setTotal(data?.totalCount ?? 0);
      }
    } catch (error) {
      console.log(error);
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  };

  useEffect(() => {
    if (reduceState?.selectedValue) {
      setPage(1);
      getApprovalLogDetails({
        nextPage: 1,
        nextPageSize: pageSize,
        nextSearch: searchText,
        nextOrderBy: sorterState.field,
        nextOrderDirection: sorterState.order,
      });
    }
  }, [
    reduceState?.selectedValue,
    reduceState?.selectedYear,
    reduceState?.selectedMonth,
  ]);

  const onChange = (pagination, filters, sorter) => {
    const nextSorter = Array.isArray(sorter) ? sorter[0] : sorter;
    const nextPage = pagination?.current || 1;
    const nextPageSize = pagination?.pageSize || pageSize;
    const nextField =
      nextSorter?.field || nextSorter?.columnKey || sorterState.field;
    const nextOrder = nextSorter?.order || sorterState.order;

    setPage(nextPage);
    setPageSize(nextPageSize);
    setSorterState({ field: nextField, order: nextOrder });

    getApprovalLogDetails({
      nextPage,
      nextPageSize,
      nextSearch: searchText,
      nextOrderBy: nextField,
      nextOrderDirection: nextOrder,
    });
  };

  const findSearchValue = (value) => {
    const nextSearch = value || "";
    setSearchText(nextSearch);
    setPage(1);
    getApprovalLogDetails({
      nextPage: 1,
      nextPageSize: pageSize,
      nextSearch,
      nextOrderBy: sorterState.field,
      nextOrderDirection: sorterState.order,
    });
  };

  return (
    <Container fluid>
      <BMTitlebar
        title="Approval Logs"
        Toolbar={
          <ChartsToolbar
            baseUrlForFiltering={baseUrlForFiltering}
            reduceState={reduceState}
            reducerDispatch={reducerDispatch}
            monthFiltration
            yearFiltration
            sectionFiltration
            subSectionFiltration
            cellFiltration
            lineFiltration
            machineFiltration
            resetButtonFiltration
          />
        }
      />
      <Row className="p-1">
        <Col></Col>
        <Col xs={6}></Col>
        <Col>
          <Search
            allowClear
            placeholder="Search..."
            onSearch={(value) => findSearchValue(value)}
          />
        </Col>
      </Row>
      <ConfigProvider
        theme={{
          components: {
            Table: {
              headerBg: "#0fa3b1",
              borderColor: "#9f9f9f",
              fontWeightStrong: 700,
              fontSize: 18,
              fontSizeIcon: 15,
              opacityLoading: 2.65,
            },
          },
        }}
      >
        <Table
          columns={columns}
          dataSource={approvalLogs}
          loading={loading}
          onChange={onChange}
          // width={"100%"}
          scroll={{ x: 3000, y: 600 }}
          pagination={{
            current: page,
            pageSize,
            total,
            showSizeChanger: true,
            pageSizeOptions: ["10", "20", "50", "100"],
            showTotal: (count, range) => `${range[0]}-${range[1]} of ${count}`,
          }}
          bordered
        />
      </ConfigProvider>
    </Container>
  );
};

export default ApprovalLogs;
