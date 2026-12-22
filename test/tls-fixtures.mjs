/*
 * Copyright (c) 2026 Huawei Technologies Co., Ltd.
 * All Rights Reserved.
 *
 * SPDX-License-Identifier: Apache-2.0
 *
 *    Licensed under the Apache License, Version 2.0 (the License); you may
 *    not use this file except in compliance with the License. You may obtain
 *    a copy of the License at
 *
 *         http://www.apache.org/licenses/LICENSE-2.0
 *
 *    Unless required by applicable law or agreed to in writing, software
 *    distributed under the License is distributed on an AS IS BASIS, WITHOUT
 *    WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied. See the
 *    License for the specific language governing permissions and limitations
 *    under the License.
 */

/** Self-signed localhost certificate and matching private key for tests only. */
export const TEST_CERTIFICATE_PEM = [
  "-----BEGIN CERTIFICATE-----",
  "MIIDCTCCAfGgAwIBAgIUePkBODa0S7EPMExOVwhMKhAsa6swDQYJKoZIhvcNAQEL",
  "BQAwFDESMBAGA1UEAwwJbG9jYWxob3N0MB4XDTI2MTIyMjAyMDgzOFoXDTM2MTIx",
  "OTAyMDgzOFowFDESMBAGA1UEAwwJbG9jYWxob3N0MIIBIjANBgkqhkiG9w0BAQEF",
  "AAOCAQ8AMIIBCgKCAQEAxogs1ndeQb/g1KZXcLEWtxh1l6i9gJp+Z359OsKRPpQj",
  "EWyyVMqth0PzXXfcoBUrZYezCt/HObWqyeWxW8IpeVICW/EXVy97JlfFmazL0rWO",
  "hZIBZT6wF4b/v1qLnaNTQlMcXm3jhRi+QlczMGiy9MOaUe67JXVSyQC+cRvHyaXC",
  "BXDFRmq7OEkhvFOlmzoA2GyjWviPj7hVjGAb2GtDT2FlDShPYzJCsBNTMcf9ISLY",
  "5g30rQy2w22EOSniiTb36RnhNtUIPP4c7tLu7APCo5EeIrkVMwIHOZPCPqai+F81",
  "xB29YXn9jyAdINsbPRUR6m0S8BwaMaY7WB736EDZtwIDAQABo1MwUTAdBgNVHQ4E",
  "FgQU2CpprUR/JFo0bfd6Wru9VRcLsVYwHwYDVR0jBBgwFoAU2CpprUR/JFo0bfd6",
  "Wru9VRcLsVYwDwYDVR0TAQH/BAUwAwEB/zANBgkqhkiG9w0BAQsFAAOCAQEAAzcn",
  "rdS3utnadTj6BzVBzVF/j6SDQkY9JGAhsLbJMWu5cYyI3Ou+zsq6bT7dttMjxkBy",
  "+37/1DTeuYyzJ+1n2+m5ewMWOF5x3S76Bq8UF8BMjDfombmEAqaqZUhJ1weV+l0K",
  "cWcjMhoK4oVDrgg+YL94AzFgfXsxp6g/aVZEkiv2GU2Cc6nHbISI6BYpRcYGiUu/",
  "Bx7wX4JiTLKoo7cRjMEAoO4Tk3pRkzlIT01j72vgQOUR+0YnC/ZG7akBzePcNT9J",
  "6jKeM7jGv3ghE7FopJRBBaHJq2QUWZUbd3YeaJvH5/t9w3W3OZ2W+O1K0TRUL1Oj",
  "mhbgcTrlYiAlfkSjqQ==",
  "-----END CERTIFICATE-----",
  "",
].join("\n");

export const TEST_PRIVATE_KEY_PEM = [
  "-----BEGIN PRIVATE KEY-----",
  "MIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQDGiCzWd15Bv+DU",
  "pldwsRa3GHWXqL2Amn5nfn06wpE+lCMRbLJUyq2HQ/Ndd9ygFStlh7MK38c5tarJ",
  "5bFbwil5UgJb8RdXL3smV8WZrMvStY6FkgFlPrAXhv+/Woudo1NCUxxebeOFGL5C",
  "VzMwaLL0w5pR7rsldVLJAL5xG8fJpcIFcMVGars4SSG8U6WbOgDYbKNa+I+PuFWM",
  "YBvYa0NPYWUNKE9jMkKwE1Mxx/0hItjmDfStDLbDbYQ5KeKJNvfpGeE21Qg8/hzu",
  "0u7sA8KjkR4iuRUzAgc5k8I+pqL4XzXEHb1hef2PIB0g2xs9FRHqbRLwHBoxpjtY",
  "HvfoQNm3AgMBAAECggEASO8F6dP4YJco9XYWcWPdQG5P5OMsmu4mucaSIuAPk7nA",
  "GEqiSNwcW7Du2suJ1ZVxV98+OyRygBTpJTqoqVju+47RJw2u0Wy0BSYBha8hQctJ",
  "DHDS6mrZLgt+MMIGwGab06XMqjQcfWzVmHGIcKRF+f1R1/+n6N7tBsKrM8pM3xrL",
  "pcA61sxvNWmemoOmY5Hr7OKgUC2xVDNzcGedmA4N1pNn8JrzDbatwKmQchYSpB4j",
  "5hcPbAtbYtjzSU/RJDcWwZy8HBIJml6rOGDflUlZT5wQDzgnscUeOAAkurIUwIzj",
  "5Rd9XqIUuWAjJKTatWqeai85CBXojE03QZ9tHfIXwQKBgQD1x9PU9ROVyoxLEERH",
  "DNHbpTKd6ZeTGdXng7lGAsOYnUhea7rQ7iqg9u/n/lDom1WsaNr76LroT10v0JfU",
  "DcEb1hUyRg84Z6c512QOLfs/ZZ10QjOsyHunTwQ5L3/1n4rTAp6IfCYMMeNIJKub",
  "KncXbZwUtIhMfM+6DwznYv3EGQKBgQDOyWq+ppUNKnF4wpP5d08Dp7HSNF3dhQSA",
  "c6EzJzwrF9Iu82YN8/gn4EZpKcibMrpqwODpVlhHAhMSVQ7RvwqP+iR6nhw4Ey2S",
  "VVvS8GGW7JLSYAecHVIaXVRStzUk1XkxRSPSXoHiWy/arRN6hPizc1tbo+tppc4s",
  "Z2jtoTbGTwKBgQD0cRWBS217IMN/NGJzt5BQP3CkFVqm9p8DbsKpmr4l3ufG4KYg",
  "fX7wMChSN2EIttTycCa7O7AItEYd8/vM7xEMOlNCeONSWeS7Zjkg0SJ83vdGVUFH",
  "qu0wbSnqJg/BnjdXvdcmLzM4FbXSXoY+AHIJXv5IqXSVfdyrU6SlzJJOoQKBgHU3",
  "29ii2U8TRitsMTFynkm2H6jGoobVxk2CPlie3w6WfEC9HJbAO2VvTrqCQwMm6GFn",
  "YJckqPnnhSQZL0NahgRDibYwNlLbHDQdSuXx+X/yLvAuG2I1hLsJOKmCzQ9KK17w",
  "kHPJutqzUhclkSscgVZIB/uUmffTU2H8ZJB/mGslAoGBALXcGRf6w9pLtgngXMdR",
  "mf6j8hWrcUrdfbqt3rrqUffOelTNgy1aQnwyzNJA0G6abcizAADsRtZ47L4mdSKY",
  "SEls2hcXI+tPIpjab8f72HvEw9CsG2WwXcjKGzDPZAR+NpIbMJBZc0rSfBmOfGkI",
  "2lJ49AFXm8NScbqPk/ajqj4Z",
  "-----END PRIVATE KEY-----",
  "",
].join("\n");
