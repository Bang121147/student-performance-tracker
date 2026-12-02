import { useState, useEffect } from "react";
import { db } from "./firebase";
import {
  collection,
  addDoc,
  deleteDoc,
  doc,
  onSnapshot,
  setDoc,
  getDoc,
  serverTimestamp,
  query,
  orderBy,
} from "firebase/firestore";

const MAX_FILE_SIZE = 250 * 1024; // จำกัด 250 KB ต่อไฟล์สำหรับ Firestore แพ็กเกจฟรี

const readFileAsDataUrl = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve({
        name: file.name,
        type: file.type,
        size: file.size,
        data: reader.result,
      });
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

const formatUrl = (url) => {
  if (!url) return "";
  const trimmed = url.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
};

const getYoutubeEmbedUrl = (url) => {
  if (!url) return null;
  const regExp =
    /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/;
  const match = url.match(regExp);
  return match ? `https://www.youtube.com/embed/${match[1]}` : null;
};

const sanitizeUsername = (u) =>
  u.trim().toLowerCase().replace(/[^a-z0-9_.-]/g, "");

const loadSavedCreds = (roleKey) => {
  try {
    const raw = localStorage.getItem(`pt_saved_creds_${roleKey}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

const emptyQuestion = () => ({
  question: "",
  options: ["", "", "", ""],
  correctIndex: 0,
});

export default function App() {
  // สถานะการล็อกอิน (รองรับทั้ง localStorage และ sessionStorage)
  const [currentUser, setCurrentUser] = useState(() => {
    try {
      const saved =
        localStorage.getItem("pt_current_user") ||
        sessionStorage.getItem("pt_current_user");
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  const [portalRole, setPortalRole] = useState("student"); // 'student' | 'teacher'
  const [authMode, setAuthMode] = useState("login"); // 'login' | 'register'
  const [rememberMe, setRememberMe] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [authForm, setAuthForm] = useState({
    username: "",
    password: "",
    name: "",
    studentId: "",
    year: "ปี 3",
    department: "คณะเทคโนโลยีสารสนเทศ",
  });
  const [authError, setAuthError] = useState("");
  const [authLoading, setAuthLoading] = useState(false);

  // ข้อมูลจาก Firestore
  const [users, setUsers] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [submissionsMap, setSubmissionsMap] = useState({});

  // ตัวกรองและตัวเลือกนักศึกษา (ฝั่งอาจารย์)
  const [filterTab, setFilterTab] = useState("all");
  const [selectedStudentUsername, setSelectedStudentUsername] = useState("");

  // ฟอร์มสร้างรายการใหม่ (ฝั่งอาจารย์)
  const [unit, setUnit] = useState("สัปดาห์ที่ 1");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [type, setType] = useState("material");
  const [dueDate, setDueDate] = useState("");
  const [maxScore, setMaxScore] = useState(10);
  const [taskLink, setTaskLink] = useState("");
  const [videoUrl, setVideoUrl] = useState("");
  const [taskFile, setTaskFile] = useState(null);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [quizQuestions, setQuizQuestions] = useState([emptyQuestion()]);

  // สถานะทำควิช & ร่างโน้ต/คะแนน
  const [activeQuizKey, setActiveQuizKey] = useState(null);
  const [studentAnswers, setStudentAnswers] = useState({});
  const [drafts, setDrafts] = useState({});

  const today = new Date().toLocaleDateString("en-CA");

  // โหลดชื่อผู้ใช้และรหัสผ่านที่บันทึกไว้ตามฝั่งที่เลือก
  useEffect(() => {
    if (currentUser) return;
    if (authMode === "login") {
      const saved = loadSavedCreds(portalRole);
      if (saved) {
        setAuthForm((prev) => ({
          ...prev,
          username: saved.username || "",
          password: saved.password || "",
        }));
        setRememberMe(true);
      } else {
        setAuthForm((prev) => ({ ...prev, username: "", password: "" }));
        setRememberMe(false);
      }
    } else {
      setAuthForm((prev) => ({ ...prev, username: "", password: "" }));
    }
  }, [portalRole, authMode, currentUser]);

  // ดึงรายชื่อผู้ใช้ทั้งหมดแบบ Real-time
  useEffect(() => {
    const unsub = onSnapshot(collection(db, "users"), (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      setUsers(list);
    });
    return () => unsub();
  }, []);

  // ดึงรายการบทเรียน/งาน/ควิชแบบ Real-time
  useEffect(() => {
    const q = query(collection(db, "tasks"), orderBy("createdAt", "desc"));
    const unsub = onSnapshot(q, (snap) => {
      const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      setTasks(list);
    });
    return () => unsub();
  }, []);

  // ดึงข้อมูลการส่งงานและคะแนนแยกตาม (งาน + นักศึกษา) แบบ Real-time
  useEffect(() => {
    const unsub = onSnapshot(collection(db, "submissions"), (snap) => {
      const map = {};
      snap.docs.forEach((d) => {
        map[d.id] = d.data();
      });
      setSubmissionsMap(map);
    });
    return () => unsub();
  }, []);

  const studentsList = users.filter((u) => u.role === "student");

  // เลือกนักศึกษาคนแรกอัตโนมัติในโหมดอาจารย์
  useEffect(() => {
    if (
      currentUser?.role === "teacher" &&
      studentsList.length > 0 &&
      !studentsList.some((s) => s.username === selectedStudentUsername)
    ) {
      setSelectedStudentUsername(studentsList[0].username);
    }
  }, [currentUser, studentsList, selectedStudentUsername]);

  // ล็อกอิน / ออกจากระบบ
  const loginSuccess = (userData, rawPassword) => {
    const safeUser = {
      username: userData.username,
      role: userData.role,
      name: userData.name,
      studentId: userData.studentId || "",
      year: userData.year || "",
      department: userData.department || "",
    };

    if (rememberMe) {
      localStorage.setItem(
        `pt_saved_creds_${userData.role}`,
        JSON.stringify({
          username: userData.username,
          password: rawPassword,
        })
      );
      localStorage.setItem("pt_current_user", JSON.stringify(safeUser));
      sessionStorage.removeItem("pt_current_user");
    } else {
      localStorage.removeItem(`pt_saved_creds_${userData.role}`);
      sessionStorage.setItem("pt_current_user", JSON.stringify(safeUser));
      localStorage.removeItem("pt_current_user");
    }

    setCurrentUser(safeUser);
    setAuthError("");
    setDrafts({});
    setActiveQuizKey(null);
  };

  const handleLogout = () => {
    const lastRole = currentUser?.role || "student";
    setCurrentUser(null);
    localStorage.removeItem("pt_current_user");
    sessionStorage.removeItem("pt_current_user");
    setPortalRole(lastRole);
    setAuthMode("login");
    setAuthError("");
    setShowPassword(false);
    setDrafts({});
    setActiveQuizKey(null);
  };

  // ล้างรหัสผ่านที่บันทึกไว้ของฝั่งปัจจุบัน
  const handleClearSavedCreds = () => {
    localStorage.removeItem(`pt_saved_creds_${portalRole}`);
    setAuthForm((prev) => ({ ...prev, username: "", password: "" }));
    setRememberMe(false);
  };

  // ล็อกอิน / สมัครสมาชิกด้วยฟอร์ม
  const handleAuthSubmit = async (e) => {
    e.preventDefault();
    setAuthError("");
    const uname = sanitizeUsername(authForm.username);
    if (!uname || !authForm.password.trim()) {
      setAuthError("กรุณากรอกชื่อผู้ใช้ (ภาษาอังกฤษ/ตัวเลข) และรหัสผ่าน");
      return;
    }

    setAuthLoading(true);
    try {
      const userRef = doc(db, "users", uname);
      const snap = await getDoc(userRef);

      if (authMode === "login") {
        if (!snap.exists()) {
          setAuthError("ไม่พบบัญชีผู้ใช้นี้ในระบบ กรุณาสมัครสมาชิกก่อน");
          setAuthLoading(false);
          return;
        }
        const data = snap.data();
        if (data.password !== authForm.password) {
          setAuthError("รหัสผ่านไม่ถูกต้อง");
          setAuthLoading(false);
          return;
        }
        if (data.role !== portalRole) {
          setAuthError(
            `บัญชีนี้เป็นบัญชีฝั่ง "${
              data.role === "student" ? "นักศึกษา" : "อาจารย์"
            }" กรุณาเลือกแถบด้านบนให้ตรงกับประเภทบัญชี`
          );
          setAuthLoading(false);
          return;
        }
        loginSuccess(data, authForm.password);
      } else {
        if (snap.exists()) {
          setAuthError("ชื่อผู้ใช้นี้ถูกใช้งานแล้ว กรุณาใช้ชื่ออื่น");
          setAuthLoading(false);
          return;
        }
        if (!authForm.name.trim()) {
          setAuthError("กรุณากรอกชื่อ-นามสกุล");
          setAuthLoading(false);
          return;
        }
        const newUser = {
          username: uname,
          password: authForm.password,
          role: portalRole,
          name: authForm.name.trim(),
          studentId:
            portalRole === "student"
              ? authForm.studentId.trim() || uname.toUpperCase()
              : "",
          year: portalRole === "student" ? authForm.year : "",
          department:
            portalRole === "teacher" ? authForm.department.trim() : "",
          createdAt: serverTimestamp(),
        };
        await setDoc(userRef, newUser);
        loginSuccess(newUser, authForm.password);
      }
    } catch (err) {
      console.error(err);
      setAuthError("เกิดข้อผิดพลาดในการเชื่อมต่อ Firebase");
    } finally {
      setAuthLoading(false);
    }
  };

  // คำนวณสถิติและเกรดของนักศึกษาแต่ละคน
  const getStudentStats = (studentUsername) => {
    const scoredTasks = tasks.filter((t) => (Number(t.maxScore) || 0) > 0);
    const totalMax = scoredTasks.reduce(
      (sum, t) => sum + (Number(t.maxScore) || 0),
      0
    );
    const totalEarned = scoredTasks.reduce((sum, t) => {
      const sub = submissionsMap[`${t.id}_${studentUsername}`];
      const sc = sub?.score;
      return sum + (sc !== null && sc !== undefined ? Number(sc) : 0);
    }, 0);

    const completed = tasks.filter((t) => {
      const st = submissionsMap[`${t.id}_${studentUsername}`]?.status;
      return st === "ส่งแล้ว" || st === "ตรวจแล้ว" || st === "เรียนแล้ว";
    }).length;

    const percent = totalMax > 0 ? (totalEarned / totalMax) * 100 : 0;
    const progressPercent =
      tasks.length > 0 ? (completed / tasks.length) * 100 : 0;

    let grade = "-";
    if (totalMax > 0) {
      if (percent >= 80) grade = "A";
      else if (percent >= 75) grade = "B+";
      else if (percent >= 70) grade = "B";
      else if (percent >= 65) grade = "C+";
      else if (percent >= 60) grade = "C";
      else if (percent >= 55) grade = "D+";
      else if (percent >= 50) grade = "D";
      else grade = "F";
    }

    return {
      totalMax,
      totalEarned,
      percent,
      completed,
      progressPercent,
      grade,
    };
  };

  // จัดการไฟล์แนบ
  const handleSelectTaskFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_FILE_SIZE) {
      alert("ไฟล์มีขนาดเกิน 250 KB กรุณาย่อไฟล์หรือใส่เป็นลิงก์แทนครับ");
      e.target.value = "";
      return;
    }
    const fileObj = await readFileAsDataUrl(file);
    setTaskFile(fileObj);
  };

  const handleSelectCardFile = async (subKey, field, e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_FILE_SIZE) {
      alert("ไฟล์มีขนาดเกิน 250 KB กรุณาย่อไฟล์หรือใส่เป็นลิงก์แทนครับ");
      e.target.value = "";
      return;
    }
    const fileObj = await readFileAsDataUrl(file);
    updateDraft(subKey, field, fileObj);
  };

  // จัดการข้อคำถามควิช (อาจารย์)
  const updateQuizQuestionText = (qIdx, val) => {
    setQuizQuestions((prev) =>
      prev.map((q, i) => (i === qIdx ? { ...q, question: val } : q))
    );
  };
  const updateQuizOption = (qIdx, optIdx, val) => {
    setQuizQuestions((prev) =>
      prev.map((q, i) =>
        i === qIdx
          ? {
              ...q,
              options: q.options.map((o, oi) => (oi === optIdx ? val : o)),
            }
          : q
      )
    );
  };
  const updateQuizCorrect = (qIdx, optIdx) => {
    setQuizQuestions((prev) =>
      prev.map((q, i) => (i === qIdx ? { ...q, correctIndex: optIdx } : q))
    );
  };
  const addQuizQuestion = () =>
    setQuizQuestions((prev) => [...prev, emptyQuestion()]);
  const removeQuizQuestion = (qIdx) => {
    if (quizQuestions.length <= 1) return;
    setQuizQuestions((prev) => prev.filter((_, i) => i !== qIdx));
  };
  const fillSampleQuiz = () => {
    setTitle("แบบทดสอบหลังเรียน บทที่ 1");
    setMaxScore(10);
    setQuizQuestions([
      {
        question: "ข้อใดคือภาษาที่ใช้สร้างโครงสร้างหน้าเว็บหลัก?",
        options: ["HTML", "Python", "SQL", "C++"],
        correctIndex: 0,
      },
      {
        question: "ฐานข้อมูลแบบ NoSQL บนระบบ Firebase มีชื่อว่าอะไร?",
        options: ["MySQL", "Cloud Firestore", "Oracle DB", "SQLite"],
        correctIndex: 1,
      },
    ]);
  };

  // อาจารย์: เพิ่มเนื้อหา / งาน / ควิช / การสอบ
  const handleAddTask = async (e) => {
    e.preventDefault();
    if (!title.trim()) return;
    if (type !== "material" && !dueDate) {
      alert("กรุณาระบุวันกำหนดส่งครับ");
      return;
    }

    let validQuestions = [];
    if (type === "quiz") {
      validQuestions = quizQuestions.filter(
        (q) => q.question.trim() && q.options.every((o) => o.trim())
      );
      if (validQuestions.length === 0) {
        alert("กรุณากรอกโจทย์และตัวเลือกควิชให้ครบอย่างน้อย 1 ข้อครับ");
        return;
      }
    }

    try {
      await addDoc(collection(db, "tasks"), {
        unit: unit.trim() || "ทั่วไป",
        title: title.trim(),
        description: description.trim(),
        type,
        dueDate: type === "material" ? "" : dueDate,
        maxScore: type === "material" ? 0 : Number(maxScore) || 10,
        taskLink: taskLink.trim(),
        videoUrl: videoUrl.trim(),
        taskFile: taskFile || null,
        quizQuestions: validQuestions,
        createdBy: currentUser.username,
        teacherName: currentUser.name,
        createdAt: serverTimestamp(),
      });

      setTitle("");
      setDescription("");
      setDueDate("");
      setMaxScore(10);
      setTaskLink("");
      setVideoUrl("");
      setTaskFile(null);
      setQuizQuestions([emptyQuestion()]);
      setFileInputKey((k) => k + 1);
    } catch (err) {
      console.error(err);
      alert("ไม่สามารถเพิ่มรายการได้ (ไฟล์อาจใหญ่เกินกำหนด)");
    }
  };

  const handleDeleteTask = async (id) => {
    if (confirm("ต้องการลบรายการนี้ใช่ไหม?")) {
      await deleteDoc(doc(db, "tasks", id));
    }
  };

  // นักศึกษา: สลับสถานะส่งงาน / เรียนแล้ว (บันทึกรายบุคคล)
  const handleToggleStudentStatus = async (task, subKey, currentSub) => {
    const isMaterial = task.type === "material";
    const curStatus =
      currentSub.status || (isMaterial ? "ยังไม่เปิดดู" : "ยังไม่ส่ง");
    const nextStatus = isMaterial
      ? curStatus === "เรียนแล้ว"
        ? "ยังไม่เปิดดู"
        : "เรียนแล้ว"
      : curStatus === "ยังไม่ส่ง"
      ? "ส่งแล้ว"
      : "ยังไม่ส่ง";

    await setDoc(
      doc(db, "submissions", subKey),
      {
        taskId: task.id,
        studentUsername: currentUser.username,
        studentName: currentUser.name,
        status: nextStatus,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  };

  // นักศึกษา: ส่งควิช + ตรวจอัตโนมัติ (บันทึกรายบุคคล)
  const handleSubmitQuiz = async (task, subKey) => {
    const questions = task.quizQuestions || [];
    const answers = studentAnswers[subKey] || {};

    if (Object.keys(answers).length < questions.length) {
      alert("กรุณาเลือกคำตอบให้ครบทุกข้อก่อนส่งครับ");
      return;
    }

    let correctCount = 0;
    questions.forEach((q, idx) => {
      if (Number(answers[idx]) === Number(q.correctIndex)) {
        correctCount += 1;
      }
    });

    const calculatedScore = Number(
      ((correctCount / questions.length) * (task.maxScore || 10)).toFixed(1)
    );

    await setDoc(
      doc(db, "submissions", subKey),
      {
        taskId: task.id,
        studentUsername: currentUser.username,
        studentName: currentUser.name,
        quizAnswers: answers,
        quizCorrectCount: correctCount,
        score: calculatedScore,
        status: "ตรวจแล้ว",
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );

    setActiveQuizKey(null);
    alert(
      `ส่งคำตอบเรียบร้อย! ตอบถูก ${correctCount}/${questions.length} ข้อ (ได้ ${calculatedScore}/${task.maxScore} คะแนน)`
    );
  };

  // นักศึกษา: บันทึกโน้ตและไฟล์แนบ
  const handleSaveStudentSubmission = async (task, subKey, currentSub) => {
    const draft = drafts[subKey] || {};
    const studentNote =
      draft.studentNote !== undefined
        ? draft.studentNote
        : currentSub.studentNote ?? "";
    const studentFile =
      draft.studentFile !== undefined
        ? draft.studentFile
        : currentSub.studentFile ?? null;

    try {
      await setDoc(
        doc(db, "submissions", subKey),
        {
          taskId: task.id,
          studentUsername: currentUser.username,
          studentName: currentUser.name,
          studentNote,
          studentFile,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      alert("บันทึกข้อความและไฟล์ฝั่งนักศึกษาแล้ว");
    } catch (err) {
      console.error(err);
      alert("บันทึกไม่สำเร็จ ขนาดไฟล์รวมในงานนี้อาจเกิน 1 MB");
    }
  };

  // อาจารย์: บันทึกคะแนน โน้ต และเอกสารเสริมให้นักศึกษาที่เลือก
  const handleSaveTeacherEval = async (
    task,
    subKey,
    currentSub,
    targetStudent
  ) => {
    const draft = drafts[subKey] || {};
    const rawScore = draft.score !== undefined ? draft.score : currentSub.score;
    const teacherNote =
      draft.teacherNote !== undefined
        ? draft.teacherNote
        : currentSub.teacherNote ?? "";
    const teacherLink =
      draft.teacherLink !== undefined
        ? draft.teacherLink
        : currentSub.teacherLink ?? "";
    const teacherFile =
      draft.teacherFile !== undefined
        ? draft.teacherFile
        : currentSub.teacherFile ?? null;

    const parsedScore =
      task.type === "material"
        ? null
        : rawScore === "" || rawScore === null || rawScore === undefined
        ? null
        : Math.min(Number(rawScore), task.maxScore);

    try {
      await setDoc(
        doc(db, "submissions", subKey),
        {
          taskId: task.id,
          studentUsername: targetStudent.username,
          studentName: targetStudent.name,
          score: parsedScore,
          teacherNote,
          teacherLink: teacherLink.trim(),
          teacherFile,
          gradedBy: currentUser.name,
          status:
            task.type === "material"
              ? currentSub.status || "ยังไม่เปิดดู"
              : parsedScore !== null
              ? "ตรวจแล้ว"
              : currentSub.status || "ยังไม่ส่ง",
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      alert(`บันทึกการประเมินให้ ${targetStudent.name} เรียบร้อย`);
    } catch (err) {
      console.error(err);
      alert("บันทึกไม่สำเร็จ ขนาดไฟล์รวมในงานนี้อาจเกิน 1 MB");
    }
  };

  const updateDraft = (key, field, value) => {
    setDrafts((prev) => ({
      ...prev,
      [key]: { ...prev[key], [field]: value },
    }));
  };

  const getTypeBadge = (taskType) => {
    if (taskType === "material") {
      return {
        label: "📚 สื่อการเรียน / วิดีโอ",
        style: "bg-teal-100 text-teal-800",
      };
    }
    if (taskType === "quiz") {
      return {
        label: "📝 ควิช / แบบทดสอบ",
        style: "bg-orange-100 text-orange-800",
      };
    }
    if (taskType === "exam") {
      return { label: "🎓 การสอบ", style: "bg-purple-100 text-purple-800" };
    }
    return {
      label: "📤 ส่งงาน / มอบหมายงาน",
      style: "bg-indigo-100 text-indigo-800",
    };
  };

  const renderFileAttachment = (file, onRemove = null) => {
    if (!file) return null;
    const isImage = file.type?.startsWith("image/");
    return (
      <div className="mt-2 bg-white border border-slate-200 rounded-md p-2 space-y-1.5">
        <div className="flex items-center justify-between gap-2 text-xs">
          <a
            href={file.data}
            download={file.name}
            className="text-blue-600 hover:underline font-medium truncate"
            title="คลิกเพื่อดาวน์โหลดไฟล์"
          >
            📎 {file.name} ({Math.ceil((file.size || 0) / 1024)} KB)
          </a>
          {onRemove && (
            <button
              type="button"
              onClick={onRemove}
              className="text-red-500 hover:text-red-700 shrink-0"
            >
              ลบไฟล์
            </button>
          )}
        </div>
        {isImage && (
          <img
            src={file.data}
            alt={file.name}
            className="max-h-40 rounded border object-contain"
          />
        )}
      </div>
    );
  };

  // โลโก้ Performance Tracker
  const BrandLogo = ({ size = "md" }) => {
    const boxClass =
      size === "lg" ? "w-12 h-12 rounded-2xl" : "w-10 h-10 rounded-xl";
    return (
      <div
        className={`${boxClass} bg-gradient-to-br from-slate-800 via-blue-700 to-sky-600 text-white flex items-center justify-center shadow-md shadow-blue-900/20 shrink-0`}
      >
        <svg
          className={size === "lg" ? "w-6 h-6" : "w-5 h-5"}
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          viewBox="0 0 24 24"
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M3 3v18h18" />
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M7 15l4-4 3 3 6-7"
          />
        </svg>
      </div>
    );
  };

  // =========================================================================
  // หน้า 1: หน้าเข้าสู่ระบบ / สมัครสมาชิกแบบกล่องเดี่ยวตรงกลาง + ระบบจำรหัส
  // =========================================================================
  if (!currentUser) {
    const hasSavedForCurrentRole = Boolean(loadSavedCreds(portalRole));

    return (
      <div className="min-h-screen bg-slate-100 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white rounded-2xl shadow-xl shadow-slate-200/80 border border-slate-200 p-7 space-y-5">
          {/* หัวแบรนด์ */}
          <div className="flex flex-col items-center text-center space-y-2">
            <BrandLogo size="lg" />
            <div>
              <h1 className="text-xl font-extrabold text-slate-900 tracking-tight">
                Performance Tracker
              </h1>
              <p className="text-xs text-slate-500 mt-0.5">
                ระบบติดตามผลการเรียน การส่งงาน และการประเมินเกรด
              </p>
            </div>
          </div>

          {/* แถบเลือกฝั่ง นักศึกษา / อาจารย์ */}
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => {
                setPortalRole("student");
                setAuthError("");
              }}
              className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border text-sm font-semibold transition cursor-pointer ${
                portalRole === "student"
                  ? "bg-blue-600 text-white border-blue-600 shadow-sm"
                  : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
              }`}
            >
              <span>🎓</span>
              <span>นักศึกษา</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setPortalRole("teacher");
                setAuthError("");
              }}
              className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border text-sm font-semibold transition cursor-pointer ${
                portalRole === "teacher"
                  ? "bg-emerald-600 text-white border-emerald-600 shadow-sm"
                  : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
              }`}
            >
              <span>💼</span>
              <span>อาจารย์</span>
            </button>
          </div>

          {/* สลับโหมด เข้าสู่ระบบ / สมัครบัญชีใหม่ */}
          <div className="flex border-b border-slate-200 text-sm font-semibold">
            <button
              type="button"
              onClick={() => {
                setAuthMode("login");
                setAuthError("");
              }}
              className={`flex-1 pb-2.5 border-b-2 transition cursor-pointer ${
                authMode === "login"
                  ? "border-slate-900 text-slate-900"
                  : "border-transparent text-slate-400 hover:text-slate-600"
              }`}
            >
              เข้าสู่ระบบ
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthMode("register");
                setAuthError("");
              }}
              className={`flex-1 pb-2.5 border-b-2 transition cursor-pointer ${
                authMode === "register"
                  ? "border-slate-900 text-slate-900"
                  : "border-transparent text-slate-400 hover:text-slate-600"
              }`}
            >
              สมัครบัญชีใหม่
            </button>
          </div>

          {authError && (
            <div className="bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl p-3">
              {authError}
            </div>
          )}

          <form onSubmit={handleAuthSubmit} className="space-y-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                ชื่อผู้ใช้ (Username) *
              </label>
              <input
                type="text"
                name="username"
                autoComplete="username"
                required
                placeholder={
                  portalRole === "student"
                    ? "เช่น 66010001 หรือ std01"
                    : "เช่น teacher01"
                }
                value={authForm.username}
                onChange={(e) =>
                  setAuthForm({ ...authForm, username: e.target.value })
                }
                className="w-full border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                รหัสผ่าน (Password) *
              </label>
              <div className="relative">
                <input
                  type={showPassword ? "text" : "password"}
                  name="password"
                  autoComplete={
                    authMode === "login" ? "current-password" : "new-password"
                  }
                  required
                  placeholder="กรอกรหัสผ่าน"
                  value={authForm.password}
                  onChange={(e) =>
                    setAuthForm({ ...authForm, password: e.target.value })
                  }
                  className="w-full border border-slate-200 rounded-xl px-3.5 py-2.5 pr-14 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-medium text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  {showPassword ? "ซ่อน" : "แสดง"}
                </button>
              </div>
            </div>

            {authMode === "register" && (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    ชื่อ-นามสกุล *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder={
                      portalRole === "student"
                        ? "เช่น นายสมชาย ใจดี"
                        : "เช่น อ.สมหญิง วิชาการ"
                    }
                    value={authForm.name}
                    onChange={(e) =>
                      setAuthForm({ ...authForm, name: e.target.value })
                    }
                    className="w-full border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm"
                  />
                </div>

                {portalRole === "student" ? (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        รหัสนักศึกษา
                      </label>
                      <input
                        type="text"
                        placeholder="เช่น 66010001"
                        value={authForm.studentId}
                        onChange={(e) =>
                          setAuthForm({
                            ...authForm,
                            studentId: e.target.value,
                          })
                        }
                        className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        ชั้นปี
                      </label>
                      <select
                        value={authForm.year}
                        onChange={(e) =>
                          setAuthForm({ ...authForm, year: e.target.value })
                        }
                        className="w-full border border-slate-200 rounded-xl px-3 py-2 text-sm bg-white"
                      >
                        <option value="ปี 1">ปี 1</option>
                        <option value="ปี 2">ปี 2</option>
                        <option value="ปี 3">ปี 3</option>
                        <option value="ปี 4">ปี 4</option>
                      </select>
                    </div>
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      คณะ / สาขาวิชา
                    </label>
                    <input
                      type="text"
                      value={authForm.department}
                      onChange={(e) =>
                        setAuthForm({
                          ...authForm,
                          department: e.target.value,
                        })
                      }
                      className="w-full border border-slate-200 rounded-xl px-3.5 py-2 text-sm"
                    />
                  </div>
                )}
              </>
            )}

            {/* ตัวเลือกจำรหัสผ่าน */}
            <div className="flex items-center justify-between pt-0.5">
              <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <span>จดจำชื่อผู้ใช้และรหัสผ่าน</span>
              </label>

              {authMode === "login" && hasSavedForCurrentRole && (
                <button
                  type="button"
                  onClick={handleClearSavedCreds}
                  className="text-[11px] text-slate-400 hover:text-red-500 cursor-pointer"
                >
                  ล้างรหัสที่จำไว้
                </button>
              )}
            </div>

            <button
              type="submit"
              disabled={authLoading}
              className={`w-full py-2.5 rounded-xl text-white font-semibold text-sm shadow-sm transition cursor-pointer ${
                portalRole === "student"
                  ? "bg-slate-900 hover:bg-slate-800"
                  : "bg-emerald-600 hover:bg-emerald-700"
              }`}
            >
              {authLoading
                ? "กำลังดำเนินการ..."
                : authMode === "login"
                ? `เข้าสู่ระบบฝั่ง${
                    portalRole === "student" ? "นักศึกษา" : "อาจารย์"
                  }`
                : "สมัครสมาชิกและเข้าใช้งาน"}
            </button>
          </form>
        </div>
      </div>
    );
  }

  // =========================================================================
  // หน้า 2: DASHBOARD หลักหลังล็อกอิน (แยกสิทธิ์ Student / Teacher)
  // =========================================================================
  const role = currentUser.role;
  const targetStudent =
    role === "student"
      ? currentUser
      : studentsList.find((s) => s.username === selectedStudentUsername) ||
        null;

  const activeStats = targetStudent
    ? getStudentStats(targetStudent.username)
    : {
        totalMax: 0,
        totalEarned: 0,
        percent: 0,
        completed: 0,
        progressPercent: 0,
        grade: "-",
      };

  const filteredTasks = tasks.filter((t) => {
    if (filterTab === "all") return true;
    if (filterTab === "material") return t.type === "material";
    if (filterTab === "work")
      return t.type === "submission" || t.type === "assignment";
    if (filterTab === "quiz") return t.type === "quiz" || t.type === "exam";
    return true;
  });

  return (
    <div className="min-h-screen bg-slate-100 text-slate-800 pb-16">
      {/* Header พร้อมชื่อผู้ใช้งานและปุ่มออกจากระบบ */}
      <header className="bg-white shadow-sm sticky top-0 z-20 border-b border-slate-200">
        <div className="max-w-5xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <BrandLogo />
            <div>
              <h1 className="text-base md:text-lg font-bold text-slate-900 leading-tight">
                Performance Tracker
              </h1>
              <p className="text-xs text-slate-500">
                {role === "student"
                  ? "พื้นที่นักศึกษา • ติดตามงานและผลการเรียน"
                  : "พื้นที่อาจารย์ • จัดการบทเรียนและประเมินเกรด"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="text-right">
              <div className="text-sm font-bold text-slate-800 flex items-center justify-end gap-1.5">
                <span>{currentUser.name}</span>
                <span
                  className={`text-[11px] px-2 py-0.5 rounded-full font-semibold ${
                    role === "student"
                      ? "bg-blue-100 text-blue-700"
                      : "bg-emerald-100 text-emerald-700"
                  }`}
                >
                  {role === "student" ? currentUser.year || "นักศึกษา" : "อาจารย์"}
                </span>
              </div>
              <div className="text-[11px] text-slate-400">
                {role === "student"
                  ? `รหัส: ${currentUser.studentId || currentUser.username}`
                  : currentUser.department || `@${currentUser.username}`}
              </div>
            </div>

            <button
              onClick={handleLogout}
              className="px-3.5 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 bg-slate-50 text-slate-700 hover:bg-red-50 hover:text-red-600 hover:border-red-200 transition cursor-pointer"
            >
              ออกจากระบบ
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 mt-6 space-y-6">
        {/* ส่วนเลือกนักศึกษาและสรุปเกรดทุกคน (แสดงเฉพาะฝั่งอาจารย์) */}
        {role === "teacher" && (
          <section className="bg-white rounded-xl shadow-sm p-5 border border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-bold text-slate-800 text-base">
                👥 รายชื่อนักศึกษาในระบบ ({studentsList.length} คน)
              </h2>
              <span className="text-xs text-slate-500">
                คลิกที่ชื่อนักศึกษาเพื่อดูงานที่ส่งและประเมินคะแนนรายบุคคล
              </span>
            </div>

            {studentsList.length === 0 ? (
              <div className="text-sm text-slate-400 bg-slate-50 rounded-lg p-4 text-center border border-dashed">
                ยังไม่มีบัญชีนักศึกษาในระบบ (สมัครบัญชีฝั่งนักศึกษาเพื่อเริ่มติดตามผล)
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                {studentsList.map((std) => {
                  const st = getStudentStats(std.username);
                  const isSelected = std.username === selectedStudentUsername;
                  return (
                    <button
                      key={std.username}
                      onClick={() => setSelectedStudentUsername(std.username)}
                      className={`p-3.5 rounded-xl border text-left transition flex items-center justify-between gap-2 cursor-pointer ${
                        isSelected
                          ? "border-emerald-500 bg-emerald-50/70 ring-2 ring-emerald-200"
                          : "border-slate-200 hover:bg-slate-50"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-sm text-slate-800 truncate">
                          {std.name}
                        </div>
                        <div className="text-xs text-slate-500">
                          {std.studentId} • {std.year}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-1">
                          คะแนน {st.totalEarned}/{st.totalMax} (
                          {st.percent.toFixed(0)}%)
                        </div>
                      </div>
                      <div className="shrink-0 w-11 h-11 rounded-lg bg-white border border-slate-200 flex flex-col items-center justify-center">
                        <span className="text-[10px] text-slate-400">เกรด</span>
                        <span className="text-base font-extrabold text-blue-700 leading-none">
                          {st.grade}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* การ์ดสรุปผลและเกรดของนักศึกษาที่กำลังดูอยู่ */}
        {targetStudent && (
          <section className="bg-white rounded-xl shadow-sm p-5 border border-slate-200 space-y-4">
            <div className="flex flex-wrap justify-between items-start gap-4">
              <div>
                <div className="text-xs font-semibold text-slate-400 mb-0.5">
                  {role === "teacher"
                    ? "กำลังดูข้อมูลและประเมินผลของนักศึกษา:"
                    : "สรุปผลการเรียนของคุณ"}
                </div>
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-bold">{targetStudent.name}</h2>
                  <span className="text-xs bg-blue-100 text-blue-700 px-2.5 py-0.5 rounded-full font-semibold">
                    {targetStudent.year || "ไม่ระบุชั้นปี"}
                  </span>
                </div>
                <p className="text-sm text-slate-500 mt-0.5">
                  รหัสนักศึกษา: {targetStudent.studentId || targetStudent.username}
                </p>
              </div>

              <div className="flex gap-3 text-center">
                <div className="bg-slate-50 border rounded-lg px-4 py-2">
                  <div className="text-xs text-slate-500">คะแนนสะสม</div>
                  <div className="text-lg font-bold">
                    {activeStats.totalEarned} / {activeStats.totalMax}
                  </div>
                </div>
                <div className="bg-slate-50 border rounded-lg px-4 py-2">
                  <div className="text-xs text-slate-500">ร้อยละ</div>
                  <div className="text-lg font-bold">
                    {activeStats.percent.toFixed(1)}%
                  </div>
                </div>
                <div className="bg-blue-50 border border-blue-200 rounded-lg px-5 py-2">
                  <div className="text-xs text-blue-600">เกรดประเมิน</div>
                  <div className="text-2xl font-extrabold text-blue-700">
                    {activeStats.grade}
                  </div>
                </div>
              </div>
            </div>

            <div>
              <div className="flex justify-between text-xs text-slate-500 mb-1">
                <span>ความคืบหน้าการเรียนและการส่งงาน</span>
                <span>
                  เสร็จสิ้น {activeStats.completed} / {tasks.length} รายการ (
                  {activeStats.progressPercent.toFixed(0)}%)
                </span>
              </div>
              <div className="w-full bg-slate-200 rounded-full h-2.5">
                <div
                  className="bg-gradient-to-r from-slate-800 via-blue-600 to-sky-500 h-2.5 rounded-full transition-all"
                  style={{ width: `${activeStats.progressPercent}%` }}
                />
              </div>
            </div>
          </section>
        )}

        {/* ฟอร์มเพิ่มสื่อการเรียน / งาน / ควิช / การสอบ (เฉพาะฝั่งอาจารย์) */}
        {role === "teacher" && (
          <section className="bg-white rounded-xl shadow-sm p-5 border border-emerald-200">
            <h3 className="font-bold text-emerald-800 mb-3">
              + เพิ่มบทเรียน สื่อการสอน งานที่มอบหมาย หรือ ควิช (เผยแพร่ให้นักศึกษาทุกคน)
            </h3>
            <form
              onSubmit={handleAddTask}
              className="grid grid-cols-1 md:grid-cols-12 gap-3"
            >
              <div className="md:col-span-3">
                <label className="block text-xs text-slate-500 mb-1">
                  หัวข้อ / สัปดาห์
                </label>
                <input
                  type="text"
                  placeholder="เช่น สัปดาห์ที่ 1"
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  className="w-full border rounded-lg px-3 py-2 text-sm"
                />
              </div>

              <div className="md:col-span-5">
                <label className="block text-xs text-slate-500 mb-1">
                  ชื่อรายการ *
                </label>
                <input
                  type="text"
                  required
                  placeholder="เช่น สไลด์บทที่ 1, วิดีโอสอน React, ควิชท้ายบท"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full border rounded-lg px-3 py-2 text-sm"
                />
              </div>

              <div className="md:col-span-4">
                <label className="block text-xs text-slate-500 mb-1">
                  ประเภทเนื้อหา
                </label>
                <select
                  value={type}
                  onChange={(e) => setType(e.target.value)}
                  className="w-full border rounded-lg px-3 py-2 text-sm bg-white"
                >
                  <option value="material">
                    📚 สื่อการเรียน (ไฟล์ / ลิงก์ / วิดีโอ)
                  </option>
                  <option value="submission">📤 ส่งงาน / งานที่มอบหมาย</option>
                  <option value="quiz">📝 ควิช (แบบทดสอบออนไลน์)</option>
                  <option value="exam">🎓 การสอบ</option>
                </select>
              </div>

              <div className="md:col-span-12">
                <label className="block text-xs text-slate-500 mb-1">
                  คำอธิบาย / คำชี้แจงเพิ่มเติม (ถ้ามี)
                </label>
                <input
                  type="text"
                  placeholder="อธิบายรายละเอียดบทเรียนหรือคำสั่งงาน..."
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full border rounded-lg px-3 py-2 text-sm"
                />
              </div>

              {type !== "material" && (
                <>
                  <div className="md:col-span-6">
                    <label className="block text-xs text-slate-500 mb-1">
                      วันกำหนดส่ง / วันสอบ *
                    </label>
                    <input
                      type="date"
                      required
                      value={dueDate}
                      onChange={(e) => setDueDate(e.target.value)}
                      className="w-full border rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="md:col-span-6">
                    <label className="block text-xs text-slate-500 mb-1">
                      คะแนนเต็ม *
                    </label>
                    <input
                      type="number"
                      min="1"
                      required
                      value={maxScore}
                      onChange={(e) => setMaxScore(e.target.value)}
                      className="w-full border rounded-lg px-3 py-2 text-sm"
                    />
                  </div>
                </>
              )}

              <div className="md:col-span-4">
                <label className="block text-xs text-slate-500 mb-1">
                  🎬 ลิงก์วิดีโอ (YouTube เล่นบนเว็บได้ทันที)
                </label>
                <input
                  type="text"
                  placeholder="https://www.youtube.com/watch?v=..."
                  value={videoUrl}
                  onChange={(e) => setVideoUrl(e.target.value)}
                  className="w-full border rounded-lg px-3 py-2 text-sm"
                />
              </div>

              <div className="md:col-span-4">
                <label className="block text-xs text-slate-500 mb-1">
                  🔗 แนบลิงก์เอกสาร / เว็บความรู้
                </label>
                <input
                  type="text"
                  placeholder="https://drive.google.com/..."
                  value={taskLink}
                  onChange={(e) => setTaskLink(e.target.value)}
                  className="w-full border rounded-lg px-3 py-2 text-sm"
                />
              </div>

              <div className="md:col-span-4">
                <label className="block text-xs text-slate-500 mb-1">
                  📎 แนบไฟล์ (PDF / รูป / เอกสาร ไม่เกิน 250 KB)
                </label>
                <input
                  key={fileInputKey}
                  type="file"
                  onChange={handleSelectTaskFile}
                  className="w-full text-xs text-slate-600 file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-medium file:bg-emerald-50 file:text-emerald-700 hover:file:bg-emerald-100 border rounded-lg p-1"
                />
              </div>

              {taskFile && (
                <div className="md:col-span-12">
                  {renderFileAttachment(taskFile, () => {
                    setTaskFile(null);
                    setFileInputKey((k) => k + 1);
                  })}
                </div>
              )}

              {/* Quiz Builder */}
              {type === "quiz" && (
                <div className="md:col-span-12 bg-orange-50/70 border border-orange-200 rounded-xl p-4 space-y-4">
                  <div className="flex flex-wrap justify-between items-center gap-2">
                    <h4 className="font-bold text-sm text-orange-900">
                      📝 สร้างข้อคำถามควิช ({quizQuestions.length} ข้อ)
                    </h4>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={fillSampleQuiz}
                        className="text-xs bg-white border border-orange-300 text-orange-700 hover:bg-orange-100 px-3 py-1 rounded-md font-medium cursor-pointer"
                      >
                        ⚡ ใส่ตัวอย่างควิชอัตโนมัติ
                      </button>
                      <button
                        type="button"
                        onClick={addQuizQuestion}
                        className="text-xs bg-orange-600 hover:bg-orange-700 text-white px-3 py-1 rounded-md font-medium cursor-pointer"
                      >
                        + เพิ่มข้อคำถาม
                      </button>
                    </div>
                  </div>

                  {quizQuestions.map((q, qIdx) => (
                    <div
                      key={qIdx}
                      className="bg-white border border-orange-200 rounded-lg p-3 space-y-2"
                    >
                      <div className="flex justify-between items-center">
                        <span className="text-xs font-bold text-orange-800">
                          ข้อที่ {qIdx + 1}
                        </span>
                        {quizQuestions.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeQuizQuestion(qIdx)}
                            className="text-xs text-red-500 hover:underline cursor-pointer"
                          >
                            ลบข้อนี้
                          </button>
                        )}
                      </div>
                      <input
                        type="text"
                        placeholder="พิมพ์คำถาม..."
                        value={q.question}
                        onChange={(e) =>
                          updateQuizQuestionText(qIdx, e.target.value)
                        }
                        className="w-full border rounded px-2.5 py-1.5 text-sm"
                      />
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        {q.options.map((opt, optIdx) => (
                          <div key={optIdx} className="flex items-center gap-2">
                            <input
                              type="radio"
                              name={`correct-${qIdx}`}
                              checked={q.correctIndex === optIdx}
                              onChange={() => updateQuizCorrect(qIdx, optIdx)}
                            />
                            <input
                              type="text"
                              placeholder={`ตัวเลือกที่ ${optIdx + 1}`}
                              value={opt}
                              onChange={(e) =>
                                updateQuizOption(qIdx, optIdx, e.target.value)
                              }
                              className={`w-full border rounded px-2 py-1 text-xs ${
                                q.correctIndex === optIdx
                                  ? "border-emerald-400 bg-emerald-50/50"
                                  : ""
                              }`}
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="md:col-span-12 flex justify-end pt-1">
                <button
                  type="submit"
                  className="bg-emerald-600 hover:bg-emerald-700 text-white font-medium rounded-lg px-6 py-2 text-sm transition shadow-sm cursor-pointer"
                >
                  + บันทึกและเผยแพร่รายการ
                </button>
              </div>
            </form>
          </section>
        )}

        {/* แท็บกรองหมวดหมู่ */}
        <div className="flex flex-wrap gap-2">
          {[
            { id: "all", label: `ทั้งหมด (${tasks.length})` },
            {
              id: "material",
              label: `📚 สื่อการเรียน/วิดีโอ (${
                tasks.filter((t) => t.type === "material").length
              })`,
            },
            {
              id: "work",
              label: `📤 งานที่ต้องส่ง (${
                tasks.filter(
                  (t) => t.type === "submission" || t.type === "assignment"
                ).length
              })`,
            },
            {
              id: "quiz",
              label: `📝 ควิชและการสอบ (${
                tasks.filter((t) => t.type === "quiz" || t.type === "exam")
                  .length
              })`,
            },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setFilterTab(tab.id)}
              className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition cursor-pointer ${
                filterTab === tab.id
                  ? "bg-slate-900 text-white shadow-sm"
                  : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-50"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* รายการบทเรียน / งาน / ควิช */}
        <section className="space-y-4">
          {filteredTasks.length === 0 ? (
            <div className="bg-white rounded-xl p-10 text-center text-slate-400 border border-dashed">
              ยังไม่มีรายการในหมวดนี้
            </div>
          ) : (
            filteredTasks.map((task) => {
              const badge = getTypeBadge(task.type);
              const isMaterial = task.type === "material";
              const isQuiz = task.type === "quiz";
              const embedUrl = getYoutubeEmbedUrl(task.videoUrl);

              const subKey = targetStudent
                ? `${task.id}_${targetStudent.username}`
                : null;
              const currentSub = (subKey && submissionsMap[subKey]) || {};
              const status =
                currentSub.status ||
                (isMaterial ? "ยังไม่เปิดดู" : "ยังไม่ส่ง");

              const submittedTotalCount = studentsList.filter((s) => {
                const st = submissionsMap[`${task.id}_${s.username}`]?.status;
                return (
                  st === "ส่งแล้ว" || st === "ตรวจแล้ว" || st === "เรียนแล้ว"
                );
              }).length;

              const isOverdue =
                !isMaterial &&
                status === "ยังไม่ส่ง" &&
                task.dueDate &&
                task.dueDate < today;

              const statusColor =
                status === "ตรวจแล้ว" || status === "เรียนแล้ว"
                  ? "bg-emerald-100 text-emerald-700"
                  : status === "ส่งแล้ว"
                  ? "bg-amber-100 text-amber-700"
                  : "bg-slate-200 text-slate-600";

              const currentStudentFile =
                subKey && drafts[subKey]?.studentFile !== undefined
                  ? drafts[subKey].studentFile
                  : currentSub.studentFile ?? null;

              const currentTeacherFile =
                subKey && drafts[subKey]?.teacherFile !== undefined
                  ? drafts[subKey].teacherFile
                  : currentSub.teacherFile ?? null;

              const quizQuestionsList = task.quizQuestions || [];
              const hasTakenQuiz =
                isQuiz &&
                currentSub.quizAnswers !== null &&
                currentSub.quizAnswers !== undefined;

              return (
                <div
                  key={task.id}
                  className="bg-white rounded-xl shadow-sm p-5 border border-slate-200 space-y-4"
                >
                  {/* หัวการ์ด */}
                  <div className="flex flex-wrap justify-between items-start gap-2">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        {task.unit && (
                          <span className="text-xs px-2 py-0.5 rounded bg-slate-800 text-white font-medium">
                            {task.unit}
                          </span>
                        )}
                        <span
                          className={`text-xs px-2.5 py-0.5 rounded font-medium ${badge.style}`}
                        >
                          {badge.label}
                        </span>
                        <h4 className="font-bold text-base">{task.title}</h4>
                        {targetStudent && (
                          <span
                            className={`text-xs px-2.5 py-0.5 rounded-full font-medium ${statusColor}`}
                          >
                            {status}
                          </span>
                        )}
                        {isOverdue && (
                          <span className="text-xs px-2.5 py-0.5 rounded-full font-medium bg-red-100 text-red-700">
                            เลยกำหนดส่ง
                          </span>
                        )}
                      </div>

                      {task.description && (
                        <p className="text-sm text-slate-600">
                          {task.description}
                        </p>
                      )}

                      <p className="text-xs text-slate-500">
                        ผู้มอบหมาย:{" "}
                        <strong className="text-slate-700">
                          {task.teacherName || "อาจารย์ผู้สอน"}
                        </strong>
                        {!isMaterial && (
                          <>
                            {" "}
                            | กำหนดส่ง: {task.dueDate || "-"} | คะแนน:{" "}
                            <strong className="text-slate-800">
                              {currentSub.score !== null &&
                              currentSub.score !== undefined
                                ? currentSub.score
                                : "-"}{" "}
                              / {task.maxScore}
                            </strong>
                          </>
                        )}
                        {role === "teacher" && (
                          <span className="ml-2 text-emerald-700 font-medium">
                            ({isMaterial ? "เรียนแล้ว" : "ส่งแล้ว"}{" "}
                            {submittedTotalCount}/{studentsList.length} คน)
                          </span>
                        )}
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      {role === "student" && isMaterial && (
                        <button
                          onClick={() =>
                            handleToggleStudentStatus(task, subKey, currentSub)
                          }
                          className={`px-3 py-1.5 rounded-lg text-xs font-medium text-white transition cursor-pointer ${
                            status === "เรียนแล้ว"
                              ? "bg-emerald-600 hover:bg-emerald-700"
                              : "bg-slate-700 hover:bg-slate-800"
                          }`}
                        >
                          {status === "เรียนแล้ว"
                            ? "✓ เรียนจบแล้ว"
                            : "ทำเครื่องหมายว่าเรียนแล้ว"}
                        </button>
                      )}

                      {role === "student" &&
                        !isMaterial &&
                        !isQuiz &&
                        status !== "ตรวจแล้ว" && (
                          <button
                            onClick={() =>
                              handleToggleStudentStatus(
                                task,
                                subKey,
                                currentSub
                              )
                            }
                            className={`px-3 py-1.5 rounded-lg text-xs font-medium text-white transition cursor-pointer ${
                              status === "ส่งแล้ว"
                                ? "bg-slate-400 hover:bg-slate-500"
                                : "bg-blue-600 hover:bg-blue-700"
                            }`}
                          >
                            {status === "ส่งแล้ว"
                              ? "ยกเลิกการส่ง"
                              : "กดส่งงาน"}
                          </button>
                        )}

                      {role === "student" && isQuiz && !hasTakenQuiz && (
                        <button
                          onClick={() =>
                            setActiveQuizKey(
                              activeQuizKey === subKey ? null : subKey
                            )
                          }
                          className="px-4 py-1.5 rounded-lg text-xs font-semibold text-white bg-orange-600 hover:bg-orange-700 transition shadow-sm cursor-pointer"
                        >
                          {activeQuizKey === subKey
                            ? "ซ่อนแบบทดสอบ"
                            : `📝 เข้าทำควิช (${quizQuestionsList.length} ข้อ)`}
                        </button>
                      )}

                      {role === "teacher" && (
                        <button
                          onClick={() => handleDeleteTask(task.id)}
                          className="text-xs text-red-500 hover:text-red-700 px-2 py-1 cursor-pointer"
                        >
                          ลบรายการ
                        </button>
                      )}
                    </div>
                  </div>

                  {/* สื่อการสอน (YouTube / ลิงก์ / ไฟล์) */}
                  {(task.videoUrl || task.taskLink || task.taskFile) && (
                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-3">
                      {embedUrl ? (
                        <div className="aspect-video w-full max-w-xl rounded-lg overflow-hidden border bg-black">
                          <iframe
                            src={embedUrl}
                            title={task.title}
                            className="w-full h-full"
                            allowFullScreen
                          />
                        </div>
                      ) : (
                        task.videoUrl && (
                          <div className="text-xs">
                            🎬 วิดีโอ:{" "}
                            <a
                              href={formatUrl(task.videoUrl)}
                              target="_blank"
                              rel="noreferrer"
                              className="text-blue-600 hover:underline font-medium break-all"
                            >
                              {task.videoUrl}
                            </a>
                          </div>
                        )
                      )}

                      {task.taskLink && (
                        <div className="text-xs">
                          🔗 ลิงก์เอกสาร/แหล่งความรู้:{" "}
                          <a
                            href={formatUrl(task.taskLink)}
                            target="_blank"
                            rel="noreferrer"
                            className="text-blue-600 hover:underline font-medium break-all"
                          >
                            {task.taskLink}
                          </a>
                        </div>
                      )}

                      {task.taskFile && (
                        <div className="max-w-md">
                          {renderFileAttachment(task.taskFile)}
                        </div>
                      )}
                    </div>
                  )}

                  {/* ทำควิช (ฝั่งนักศึกษา) */}
                  {isQuiz &&
                    role === "student" &&
                    activeQuizKey === subKey &&
                    !hasTakenQuiz && (
                      <div className="bg-orange-50 border border-orange-200 rounded-xl p-4 space-y-4">
                        <h5 className="font-bold text-sm text-orange-900">
                          📝 แบบทดสอบ: {task.title} (คะแนนเต็ม {task.maxScore})
                        </h5>
                        {quizQuestionsList.map((q, qIdx) => (
                          <div
                            key={qIdx}
                            className="bg-white rounded-lg p-3 border border-orange-100 space-y-2"
                          >
                            <p className="text-sm font-semibold">
                              {qIdx + 1}. {q.question}
                            </p>
                            <div className="space-y-1.5">
                              {q.options.map((opt, optIdx) => (
                                <label
                                  key={optIdx}
                                  className="flex items-center gap-2 text-sm cursor-pointer p-1.5 rounded hover:bg-orange-50"
                                >
                                  <input
                                    type="radio"
                                    name={`take-${subKey}-${qIdx}`}
                                    checked={
                                      studentAnswers[subKey]?.[qIdx] === optIdx
                                    }
                                    onChange={() =>
                                      setStudentAnswers((prev) => ({
                                        ...prev,
                                        [subKey]: {
                                          ...(prev[subKey] || {}),
                                          [qIdx]: optIdx,
                                        },
                                      }))
                                    }
                                  />
                                  <span>{opt}</span>
                                </label>
                              ))}
                            </div>
                          </div>
                        ))}
                        <div className="flex justify-end">
                          <button
                            onClick={() => handleSubmitQuiz(task, subKey)}
                            className="bg-orange-600 hover:bg-orange-700 text-white text-sm font-semibold px-5 py-2 rounded-lg shadow-sm cursor-pointer"
                          >
                            ส่งคำตอบและตรวจคะแนนทันที
                          </button>
                        </div>
                      </div>
                    )}

                  {/* ผลลัพธ์ควิชของนักศึกษาที่ดูอยู่ */}
                  {isQuiz && hasTakenQuiz && targetStudent && (
                    <div className="bg-emerald-50/60 border border-emerald-200 rounded-xl p-4 space-y-2">
                      <div className="flex flex-wrap justify-between items-center gap-2">
                        <span className="text-sm font-bold text-emerald-800">
                          ✅ ผลการทำควิชของ {targetStudent.name}: ตอบถูก{" "}
                          {currentSub.quizCorrectCount} /{" "}
                          {quizQuestionsList.length} ข้อ (ได้ {currentSub.score}{" "}
                          / {task.maxScore} คะแนน)
                        </span>
                        {role === "teacher" && (
                          <button
                            onClick={async () => {
                              if (
                                confirm(
                                  `รีเซ็ตให้ ${targetStudent.name} ทำควิชนี้ใหม่ไหม?`
                                )
                              ) {
                                await setDoc(
                                  doc(db, "submissions", subKey),
                                  {
                                    quizAnswers: null,
                                    quizCorrectCount: null,
                                    score: null,
                                    status: "ยังไม่ส่ง",
                                  },
                                  { merge: true }
                                );
                              }
                            }}
                            className="text-xs text-orange-700 hover:underline cursor-pointer"
                          >
                            รีเซ็ตให้ทำใหม่
                          </button>
                        )}
                      </div>

                      <div className="space-y-1.5 pt-1">
                        {quizQuestionsList.map((q, qIdx) => {
                          const chosen = Number(currentSub.quizAnswers[qIdx]);
                          const isCorrect = chosen === Number(q.correctIndex);
                          return (
                            <div
                              key={qIdx}
                              className="text-xs bg-white p-2 rounded border border-slate-200"
                            >
                              <div className="font-medium">
                                {qIdx + 1}. {q.question}
                              </div>
                              <div
                                className={
                                  isCorrect
                                    ? "text-emerald-700"
                                    : "text-red-600"
                                }
                              >
                                คำตอบที่เลือก: {q.options[chosen]}{" "}
                                {isCorrect
                                  ? "✓ ถูกต้อง"
                                  : `✗ (เฉลย: ${q.options[q.correctIndex]})`}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* โน้ตและไฟล์แนบ 2 ฝั่ง (แยกตามนักศึกษาที่เลือก) */}
                  {targetStudent && subKey && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-slate-100">
                      {/* ฝั่งนักศึกษา */}
                      <div className="bg-blue-50/50 p-3 rounded-lg border border-blue-100">
                        <label className="block text-xs font-semibold text-blue-800 mb-1.5">
                          โน้ตและไฟล์ส่งงาน ({targetStudent.name})
                        </label>
                        {role === "student" ? (
                          <div className="space-y-2">
                            <textarea
                              rows="2"
                              className="w-full border rounded-md p-2 text-sm bg-white"
                              placeholder="พิมพ์โน้ตสรุป คำถาม หรือข้อความถึงอาจารย์..."
                              value={
                                drafts[subKey]?.studentNote ??
                                currentSub.studentNote ??
                                ""
                              }
                              onChange={(e) =>
                                updateDraft(
                                  subKey,
                                  "studentNote",
                                  e.target.value
                                )
                              }
                            />

                            <div>
                              <label className="block text-[11px] text-slate-500 mb-1">
                                แนบไฟล์งาน / โน้ต (ไม่เกิน 250 KB)
                              </label>
                              <input
                                type="file"
                                onChange={(e) =>
                                  handleSelectCardFile(subKey, "studentFile", e)
                                }
                                className="w-full text-xs text-slate-600 file:mr-2 file:py-1 file:px-2.5 file:rounded file:border-0 file:text-xs file:font-medium file:bg-blue-100 file:text-blue-700 hover:file:bg-blue-200 bg-white border rounded p-1"
                              />
                              {renderFileAttachment(currentStudentFile, () =>
                                updateDraft(subKey, "studentFile", null)
                              )}
                            </div>

                            <button
                              onClick={() =>
                                handleSaveStudentSubmission(
                                  task,
                                  subKey,
                                  currentSub
                                )
                              }
                              className="bg-blue-600 hover:bg-blue-700 text-white text-xs px-3 py-1.5 rounded font-medium cursor-pointer"
                            >
                              บันทึกโน้ตและไฟล์
                            </button>
                          </div>
                        ) : (
                          <div className="space-y-2">
                            <p className="text-sm text-slate-700 whitespace-pre-wrap">
                              {currentSub.studentNote || (
                                <span className="text-slate-400">
                                  - นักศึกษายังไม่ได้ใส่ข้อความ -
                                </span>
                              )}
                            </p>
                            {currentSub.studentFile &&
                              renderFileAttachment(currentSub.studentFile)}
                          </div>
                        )}
                      </div>

                      {/* ฝั่งอาจารย์ */}
                      <div className="bg-emerald-50/50 p-3 rounded-lg border border-emerald-100">
                        <label className="block text-xs font-semibold text-emerald-800 mb-1.5">
                          การประเมิน โน้ต และเอกสารเสริม (ฝั่งอาจารย์)
                          {currentSub.gradedBy && (
                            <span className="font-normal text-slate-500 ml-1">
                              • โดย {currentSub.gradedBy}
                            </span>
                          )}
                        </label>
                        {role === "teacher" ? (
                          <div className="space-y-2">
                            {!isMaterial && (
                              <div className="flex items-center gap-2">
                                <span className="text-xs text-slate-600">
                                  ให้คะแนน:
                                </span>
                                <input
                                  type="number"
                                  step="0.5"
                                  min="0"
                                  max={task.maxScore}
                                  className="w-20 border rounded px-2 py-1 text-sm bg-white text-center"
                                  value={
                                    drafts[subKey]?.score ??
                                    currentSub.score ??
                                    ""
                                  }
                                  onChange={(e) =>
                                    updateDraft(subKey, "score", e.target.value)
                                  }
                                />
                                <span className="text-xs text-slate-500">
                                  / {task.maxScore}
                                </span>
                              </div>
                            )}

                            <textarea
                              rows="2"
                              className="w-full border rounded-md p-2 text-sm bg-white"
                              placeholder={`พิมพ์ข้อเสนอแนะให้ ${targetStudent.name}...`}
                              value={
                                drafts[subKey]?.teacherNote ??
                                currentSub.teacherNote ??
                                ""
                              }
                              onChange={(e) =>
                                updateDraft(
                                  subKey,
                                  "teacherNote",
                                  e.target.value
                                )
                              }
                            />

                            <input
                              type="text"
                              className="w-full border rounded-md px-2 py-1.5 text-xs bg-white"
                              placeholder="แนบลิงก์เพิ่มเติม (เช่น เฉลย หรือสื่อเสริม)"
                              value={
                                drafts[subKey]?.teacherLink ??
                                currentSub.teacherLink ??
                                ""
                              }
                              onChange={(e) =>
                                updateDraft(
                                  subKey,
                                  "teacherLink",
                                  e.target.value
                                )
                              }
                            />

                            <div>
                              <label className="block text-[11px] text-slate-500 mb-1">
                                แนบไฟล์เพิ่มเติม (ไม่เกิน 250 KB)
                              </label>
                              <input
                                type="file"
                                onChange={(e) =>
                                  handleSelectCardFile(subKey, "teacherFile", e)
                                }
                                className="w-full text-xs text-slate-600 file:mr-2 file:py-1 file:px-2.5 file:rounded file:border-0 file:text-xs file:font-medium file:bg-emerald-100 file:text-emerald-700 hover:file:bg-emerald-200 bg-white border rounded p-1"
                              />
                              {renderFileAttachment(currentTeacherFile, () =>
                                updateDraft(subKey, "teacherFile", null)
                              )}
                            </div>

                            <button
                              onClick={() =>
                                handleSaveTeacherEval(
                                  task,
                                  subKey,
                                  currentSub,
                                  targetStudent
                                )
                              }
                              className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs px-3 py-1.5 rounded font-medium cursor-pointer"
                            >
                              บันทึกการประเมินให้ {targetStudent.name}
                            </button>
                          </div>
                        ) : (
                          <div className="space-y-2">
                            <p className="text-sm text-slate-700 whitespace-pre-wrap">
                              {currentSub.teacherNote || (
                                <span className="text-slate-400">
                                  - ยังไม่มีโน้ตจากอาจารย์ -
                                </span>
                              )}
                            </p>
                            {currentSub.teacherLink && (
                              <div className="text-xs">
                                🔗 ลิงก์จากอาจารย์:{" "}
                                <a
                                  href={formatUrl(currentSub.teacherLink)}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-emerald-700 hover:underline break-all font-medium"
                                >
                                  {currentSub.teacherLink}
                                </a>
                              </div>
                            )}
                            {currentSub.teacherFile &&
                              renderFileAttachment(currentSub.teacherFile)}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </section>
      </main>
    </div>
  );
}