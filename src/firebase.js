import { initializeApp } from "firebase/app";
import { getFirestore } from "firebase/firestore";

const firebaseConfig = {
  apiKey: "AIzaSyB9QA1-jGX6hQ7H3EeAyD7bbVaDtY5z6CM",
  authDomain: "student-tracker-6094c.firebaseapp.com",
  projectId: "student-tracker-6094c",
  storageBucket: "student-tracker-6094c.firebasestorage.app",
  messagingSenderId: "731629820310",
  appId: "1:731629820310:web:bb5a79250049d67b31e5b7",
  measurementId: "G-TGXT9N7X9P"
};

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app);